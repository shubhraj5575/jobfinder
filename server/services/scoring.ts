import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import { jobs, resumeProfile, jobMatches, type JobMatch, type MatchDimensions } from "../db/schema.ts";
import { getProvider, type LlmProvider } from "./llm/index.ts";
import { ARCHETYPES } from "./profile.ts";

export const SCORE_BATCH_MAX = Number(process.env.SCORE_BATCH_MAX) > 0
  ? Number(process.env.SCORE_BATCH_MAX)
  : 10;

const MAX_TOKENS = Number(process.env.SCORE_MAX_TOKENS) > 0
  ? Number(process.env.SCORE_MAX_TOKENS)
  : 1024;

function sha(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** Hash of the job fields that affect a score — a re-fetch that changes the JD
 *  changes this and forces exactly one re-score. */
function jobHashOf(j: { title: string; company: string; location: string | null; description: string | null }): string {
  return sha([j.title, j.company, j.location ?? "", j.description ?? ""].join(""));
}

function profileHashOf(profile: unknown): string {
  return sha(JSON.stringify(profile ?? null));
}

function clampScore(n: unknown): number {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

function parseDeadline(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Parse the model's JSON, tolerating ```json fences and surrounding prose. */
function parseScore(text: string): {
  score: number;
  archetype: string | null;
  rationale: string | null;
  dimensions: MatchDimensions | null;
  eligible: boolean | null;
  eligibilityFlags: string[] | null;
  deadline: string | null;
} {
  let raw = text.trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  else {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  }
  const obj = JSON.parse(raw);
  const archetype = typeof obj.archetype === "string" && ARCHETYPES.includes(obj.archetype)
    ? obj.archetype
    : null;
  const elig = obj.eligibility;
  return {
    score: clampScore(obj.score),
    archetype,
    rationale: typeof obj.rationale === "string" ? obj.rationale : null,
    dimensions: obj.dimensions && typeof obj.dimensions === "object" ? (obj.dimensions as MatchDimensions) : null,
    eligible: typeof elig?.eligible === "boolean" ? elig.eligible : null,
    eligibilityFlags: Array.isArray(elig?.flags)
      ? elig.flags.filter((f: unknown): f is string => typeof f === "string")
      : null,
    deadline: parseDeadline(obj.deadline),
  };
}

function truncate(s: string | null | undefined, n: number): string {
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

/** career-ops A–F condensed into a single JSON-returning prompt. */
function buildPrompt(
  job: { title: string; company: string; location: string | null; description: string | null },
  profile: unknown
): string {
  return [
    "You are a strict technical recruiter. Score how well the CANDIDATE matches the JOB.",
    "Return ONLY compact JSON, no prose, with this exact shape:",
    `{"score": <0-100 integer>, "archetype": <one of ${ARCHETYPES.join("|")}>,`,
    `"rationale": <one sentence>, "dimensions": {`,
    `"skills":{"score":0-100,"note":""},"seniority":{"score":0-100,"note":""},`,
    `"domain":{"score":0-100,"note":""},"location":{"score":0-100,"note":""}},`,
    `"eligibility":{"eligible":<true|false>,"flags":[<short strings>]},`,
    `"deadline":<ISO date/datetime string or null>}`,
    "Scoring guide (A=90+ exceptional fit, B=75-89 strong, C=60-74 partial, D=40-59 weak, F=<40 poor).",
    "`archetype` is the candidate role this job best fits.",
    "`eligibility.eligible` is false ONLY when the candidate cannot realistically apply:",
    "citizenship/security-clearance/work-authorization the candidate lacks (check the",
    "profile's preferences.workAuth), on-site in a country the candidate cannot work in,",
    "or seniority far above the candidate's level. List each blocker in `flags` (empty if eligible).",
    "",
    "CANDIDATE PROFILE (JSON):",
    truncate(JSON.stringify(profile), 6000),
    "",
    "JOB:",
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    `Location: ${job.location ?? "unspecified"}`,
    `Description: ${truncate(job.description, 6000)}`,
  ].join("\n");
}

async function readProfile(db: DbHandle): Promise<unknown | null> {
  const row = await db.select().from(resumeProfile).limit(1).get();
  if (!row || row.profile == null) return null;
  return row.profile;
}

export interface ScoreOpts {
  /** Inject a provider; pass null to force the no-op path. Omit to use getProvider(). */
  provider?: LlmProvider | null;
  /** Re-score even on a cache hit. */
  force?: boolean;
}

/**
 * Score one job against the resume profile, with a (jobId, jobHash, profileHash)
 * cache. No-ops (returns null) when the job/profile/provider is missing. On a
 * cache hit it returns the stored row WITHOUT calling the LLM.
 */
export async function scoreJob(
  db: DbHandle,
  jobId: number,
  opts: ScoreOpts = {}
): Promise<JobMatch | null> {
  const provider = opts.provider !== undefined ? opts.provider : getProvider();
  if (!provider) return null;

  const job = await db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  if (!job) return null;

  const profile = await readProfile(db);
  if (profile == null) return null;

  const jobHash = jobHashOf(job);
  const profileHash = profileHashOf(profile);

  const existing = await db.select().from(jobMatches).where(eq(jobMatches.jobId, jobId)).get();
  if (
    !opts.force &&
    existing &&
    existing.jobHash === jobHash &&
    existing.profileHash === profileHash
  ) {
    return existing; // cache hit — no LLM call
  }

  const text = await provider.complete(buildPrompt(job, profile), {
    responseJson: true,
    maxTokens: MAX_TOKENS,
  });
  const parsed = parseScore(text);
  const now = new Date().toISOString();

  if (parsed.deadline && job.deadlineSource === "none") {
    await db
      .update(jobs)
      .set({ deadline: parsed.deadline, deadlineSource: "llm" })
      .where(eq(jobs.id, jobId))
      .run();
  }

  await db.insert(jobMatches)
    .values({
      jobId,
      matchScore: parsed.score,
      archetype: parsed.archetype,
      rationale: parsed.rationale,
      dimensions: parsed.dimensions,
      eligible: parsed.eligible,
      eligibilityFlags: parsed.eligibilityFlags,
      jobHash,
      profileHash,
      provider: provider.name,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: jobMatches.jobId,
      set: {
        matchScore: parsed.score,
        archetype: parsed.archetype,
        rationale: parsed.rationale,
        dimensions: parsed.dimensions,
        eligible: parsed.eligible,
        eligibilityFlags: parsed.eligibilityFlags,
        jobHash,
        profileHash,
        provider: provider.name,
        createdAt: now,
      },
    })
    .run();

  return (await db.select().from(jobMatches).where(eq(jobMatches.jobId, jobId)).get()) ?? null;
}

/** Score up to SCORE_BATCH_MAX jobs (sequential — gentle on free-tier limits). */
export async function scoreTopN(
  db: DbHandle,
  jobIds: number[],
  opts: ScoreOpts = {}
): Promise<JobMatch[]> {
  const out: JobMatch[] = [];
  for (const id of jobIds.slice(0, SCORE_BATCH_MAX)) {
    // Isolate each job: a rate-limit (429) or unparseable response on one job
    // is logged and skipped, not fatal to the whole batch.
    try {
      const m = await scoreJob(db, id, opts);
      if (m) out.push(m);
    } catch (e) {
      console.error(`[scoring] job ${id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}

/** Cached matches for a set of jobIds (no LLM). Used to attach scores to search. */
export async function getMatchesFor(
  db: DbHandle,
  jobIds: number[]
): Promise<Map<number, JobMatch>> {
  const map = new Map<number, JobMatch>();
  if (!jobIds.length) return map;
  const rows = await db.select().from(jobMatches).where(inArray(jobMatches.jobId, jobIds)).all();
  for (const r of rows) map.set(r.jobId, r);
  return map;
}

/** Single cached match (no LLM). */
export async function getMatch(db: DbHandle, jobId: number): Promise<JobMatch | null> {
  return (await db.select().from(jobMatches).where(eq(jobMatches.jobId, jobId)).get()) ?? null;
}

/**
 * Ranked scored jobs for the Matches view, best first — WITHOUT jobs the user
 * can't apply to: regex-blocked listings and LLM-flagged ineligible ones are
 * hidden (NULL = unknown/pre-upgrade → kept). No LLM calls.
 */
export async function listMatches(
  db: DbHandle,
  limit: number
): Promise<Array<Record<string, unknown>>> {
  const rows = await db
    .select()
    .from(jobMatches)
    .innerJoin(jobs, eq(jobMatches.jobId, jobs.id))
    .where(
      and(
        or(isNull(jobs.eligibility), ne(jobs.eligibility, "blocked")),
        or(isNull(jobMatches.eligible), eq(jobMatches.eligible, true))
      )
    )
    .orderBy(desc(jobMatches.matchScore))
    .limit(limit)
    .all();
  return rows.map((r) => ({ ...r.jobs, match: r.job_matches }));
}
