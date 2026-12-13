import { eq, desc } from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import { jobs, applications, tailoredDocs, jobMatches, type TailoredDoc } from "../db/schema.ts";
import { getProvider, type LlmProvider } from "./llm/index.ts";
import { getProfile } from "./profile.ts";
import { coverageScore, extractKeywords } from "./ats.ts";

const MAX_TOKENS = Number(process.env.TAILOR_MAX_TOKENS) > 0
  ? Number(process.env.TAILOR_MAX_TOKENS)
  : 4096;

/**
 * ATS gate threshold: a kept doc scoring below this triggers exactly one
 * retry. Read from process.env at call time (not frozen at module load) so
 * tests can flip ATS_RETRY_MIN per-case via save/restore, same as
 * llm/index.ts's getProvider() reads its env vars lazily.
 */
function atsRetryMin(): number {
  const n = Number(process.env.ATS_RETRY_MIN);
  return n > 0 ? n : 70;
}

function truncate(s: string | null | undefined, n: number): string {
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function parseDocs(text: string): { resume: string; coverLetter: string } {
  let raw = text.trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  else {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  }
  const obj = JSON.parse(raw);
  return {
    resume: typeof obj.resume === "string" ? obj.resume : "",
    coverLetter: typeof obj.coverLetter === "string" ? obj.coverLetter : "",
  };
}

function buildPrompt(
  job: { title: string; company: string; location: string | null; description: string | null },
  profile: unknown,
  emphasisKeywords?: string[]
): string {
  const candidate = profile && typeof profile === "object" ? profile as Record<string, unknown> : {};
  const { resumeText, ...structuredProfile } = candidate;
  const lines = [
    "You are an expert resume writer. Tailor the CANDIDATE to the JOB.",
    "Mirror the job's real ATS keywords; never invent experience the candidate lacks.",
    "Pick the single strongest 'angle' (the candidate's most relevant story for THIS job) and lead with it.",
    "Return ONLY compact JSON: {\"resume\": <markdown>, \"coverLetter\": <markdown>}.",
    "The resume is a full tailored resume in markdown. The cover letter is 3 short paragraphs.",
  ];
  if (emphasisKeywords && emphasisKeywords.length) {
    lines.push(
      "The resume is currently missing ATS keywords the job cares about. Naturally incorporate " +
        "and emphasize these EXACT terms wherever the candidate's real experience genuinely supports " +
        "them — verbatim, do not paraphrase them away. Never fabricate experience the candidate " +
        "doesn't have just to mention a term.",
      `Emphasize: ${emphasisKeywords.join(", ")}`
    );
  }
  lines.push(
    "",
    "CANDIDATE PROFILE (JSON):",
    truncate(JSON.stringify(structuredProfile), 6000),
    "",
    "SOURCE RESUME (candidate-provided facts):",
    typeof resumeText === "string" ? truncate(resumeText, 12000) : "Not provided.",
    "",
    "JOB:",
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    `Location: ${job.location ?? "unspecified"}`,
    `Description: ${truncate(job.description, 6000)}`
  );
  return lines.join("\n");
}

export interface TailorOpts {
  provider?: LlmProvider | null;
  /** Verbatim terms to naturally emphasize/incorporate in the resume (merged
   *  with any missing keywords found by the ATS gate on a retry). */
  emphasisKeywords?: string[];
}

/**
 * Generate a tailored resume + cover letter for one job (explicit Tailor button
 * only — never during refresh/scoring). Inserts a new tailored_docs row
 * (latest-wins), snapshots the cached match score, and links the tracked
 * application if one exists. No-ops (null) without job/profile/provider.
 *
 * The system NEVER logs into a job site or submits — this only produces text the
 * user copies into the real application themselves.
 */
export async function tailorJob(
  db: DbHandle,
  jobId: number,
  opts: TailorOpts = {}
): Promise<TailoredDoc | null> {
  const provider = opts.provider !== undefined ? opts.provider : getProvider();
  if (!provider) return null;

  const job = await db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  if (!job) return null;

  const profileRow = await getProfile(db);
  if (!profileRow) return null;

  // ATS gate keywords come from the job description alone (pure, deterministic,
  // free — no provider.embed() in this path by design: the retry gate must not
  // depend on a network call or cost money on every tailor attempt. The
  // embedding blend in ats.ts's atsScore() stays available for display
  // elsewhere, just not as the thing that decides whether we retry).
  const keywords = extractKeywords(job.description ?? "");

  // Attempt 1.
  const text1 = await provider.complete(
    buildPrompt(job, profileRow.profile, opts.emphasisKeywords),
    { responseJson: true, maxTokens: MAX_TOKENS }
  );
  const doc1 = parseDocs(text1);
  const coverage1 = coverageScore(doc1.resume, keywords);

  let kept = doc1;
  let coverage = coverage1;

  // Retry EXACTLY ONCE when the gate fails. Ties are impossible to lose here
  // (retry only runs when doc1 is already below threshold), but if the retry
  // scores no higher than doc1, doc1 (the first attempt) is kept — see the
  // strict ">" below. The retry is best-effort: attempt 1 is the persisted
  // floor, so any attempt-2 failure (429 throw, malformed JSON) must not
  // discard the already-successful attempt 1 — swallow, log, keep doc1.
  if (coverage1.score < atsRetryMin()) {
    try {
      const merged = Array.from(
        new Set([...(opts.emphasisKeywords ?? []), ...coverage1.missing])
      );
      const text2 = await provider.complete(buildPrompt(job, profileRow.profile, merged), {
        responseJson: true,
        maxTokens: MAX_TOKENS,
      });
      const doc2 = parseDocs(text2);
      const coverage2 = coverageScore(doc2.resume, keywords);

      // Keep the higher-scoring doc. On a tie, keep the FIRST doc (doc1) — an
      // identical-scoring retry adds no value, and preferring the earlier,
      // already-generated doc avoids churn for no gain.
      if (coverage2.score > coverage1.score) {
        kept = doc2;
        coverage = coverage2;
      }
    } catch (e) {
      console.error(
        `[tailor] retry failed for job ${jobId}, keeping attempt 1: ${
          e instanceof Error ? e.message : String(e)
        }`
      );
    }
  }

  const match = await db.select().from(jobMatches).where(eq(jobMatches.jobId, jobId)).get();
  const now = new Date().toISOString();

  const doc = await db
    .insert(tailoredDocs)
    .values({
      jobId,
      resumeMarkdown: kept.resume,
      coverLetterMarkdown: kept.coverLetter,
      matchScore: match?.matchScore ?? null,
      createdAt: now,
      atsScore: coverage.score,
      atsMatched: coverage.matched,
      atsMissing: coverage.missing,
    })
    .returning()
    .get();

  // Link the tracked application (if any) to this latest doc.
  const app = await db.select().from(applications).where(eq(applications.jobId, jobId)).get();
  if (app) {
    await db.update(applications)
      .set({ tailoredDocId: doc.id, updatedAt: now })
      .where(eq(applications.jobId, jobId))
      .run();
  }

  return doc;
}

/** Latest tailored doc for a job (no LLM). */
export async function getLatestTailored(
  db: DbHandle,
  jobId: number
): Promise<TailoredDoc | null> {
  return (
    (await db
      .select()
      .from(tailoredDocs)
      .where(eq(tailoredDocs.jobId, jobId))
      .orderBy(desc(tailoredDocs.id))
      .limit(1)
      .get()) ?? null
  );
}
