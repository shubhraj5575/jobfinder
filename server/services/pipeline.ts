import type { DbBundle } from "../db/index.ts";
import { applications } from "../db/schema.ts";
import { TARGET_ROLES } from "../connectors/jobspy.config.ts";
import { jobSpyConnectors, jittered } from "../connectors/jobspy.ts";
import { connectors as registryConnectors } from "../connectors/registry.ts";
import type { Connector } from "../connectors/types.ts";
import { refresh, type RefreshResult } from "./refresh.ts";
import { scoreTopN, SCORE_BATCH_MAX } from "./scoring.ts";
import { tailorJob } from "./tailoring.ts";
import { getProfile } from "./profile.ts";
import { screenJob } from "./eligibility.ts";
import { indiaLocationSql } from "./geo.ts";
import { getProvider, type LlmProvider } from "./llm/index.ts";
import { createEvent, seedStatusHistory } from "./applicationEvents.ts";

/**
 * The one-click pipeline: refresh sources → screen + pick remote/India jobs
 * matching MY target roles (profile-driven; unscored first) → AI-score them
 * against the resume profile → auto-queue eligible high-scorers onto the board
 * (with an "Apply" calendar event) → auto-tailor resume + cover letter for the best of
 * them. State lives in a module-level singleton the UI polls; the run itself is
 * a plain promise so nothing is lost if the client navigates away mid-run.
 *
 * What is deliberately NOT automated: the final submit on the job site (ATS
 * portals need logins + CAPTCHAs and ban bots). The Saved column is the apply
 * queue — every card arrives with tailored docs, the apply URL and a reminder.
 */

export type PipelineStage =
  | "idle"
  | "refresh"
  | "score"
  | "queue"
  | "tailor"
  | "done"
  | "error";

export interface PipelineStatus {
  running: boolean;
  stage: PipelineStage;
  startedAt: string | null;
  finishedAt: string | null;
  refresh: RefreshResult | null;
  /** Appliable (non-blocked) remote/India role-matching jobs in the DB (the pool). */
  candidates: number;
  /** Role-matching jobs the eligibility screen excluded (never sent to the LLM). */
  screenedOut: number;
  /** How many of those this run will score (≤ SCORE_BATCH_MAX). */
  toScore: number;
  /** Scores completed so far this run (live). */
  scored: number;
  /** Eligible high-scorers auto-added to the board this run. */
  queued: number;
  /** Jobs picked for auto-tailoring this run. */
  toTailor: number;
  /** Tailored docs completed so far this run (live). */
  tailored: number;
  /** Non-fatal reason scoring was skipped (no provider / no profile). */
  warning: string | null;
  error: string | null;
}

/** Score threshold a match must reach to be auto-queued / auto-tailored. */
export const AUTO_APPLY_MIN_SCORE = Number(process.env.AUTO_APPLY_MIN_SCORE) > 0
  ? Number(process.env.AUTO_APPLY_MIN_SCORE)
  : 70;

/** Auto-tailoring is the most expensive LLM call — hard per-run cap. */
export const AUTO_TAILOR_MAX = Number(process.env.AUTO_TAILOR_MAX) > 0
  ? Number(process.env.AUTO_TAILOR_MAX)
  : 3;

/** Board hygiene: never dump more than this many auto-queued cards per run. */
const AUTO_QUEUE_MAX = 10;

/**
 * The ⚡ pipeline's source list: the registry APIs plus any enabled JobSpy
 * boards (jittered, same spacing as `npm run fetch:jobspy`). Scrapers run
 * sequentially and add ~1–3 min per run; set PIPELINE_SCRAPE=0 to keep ⚡
 * API-only. The fast ↻ /api/refresh and `npm run fetch` never include them.
 * Env is read per call so the flag is testable and hot-swappable.
 */
function pipelineConnectors(): Connector[] {
  const scrapeOff = /^(0|false|no|off)$/i.test(process.env.PIPELINE_SCRAPE ?? "");
  if (scrapeOff) return registryConnectors;
  return [...registryConnectors, ...jittered(jobSpyConnectors.filter((c) => c.enabled()))];
}

export interface PipelineOpts {
  /** Fetch all sources first (default true). false = score-only run. */
  refresh?: boolean;
  /** Max jobs to score this run; clamped to SCORE_BATCH_MAX. */
  limit?: number;
  /** Run the auto-queue + auto-tailor stages (default true). */
  auto?: boolean;
  /** Override AUTO_APPLY_MIN_SCORE (tests). */
  minScore?: number;
  /** Override AUTO_TAILOR_MAX (tests). */
  tailorMax?: number;
  /** Injectable for tests — passed through to refresh(). */
  connectors?: Connector[];
  /** Injectable for tests — passed through to scoring/tailoring. */
  provider?: LlmProvider | null;
}

/**
 * Curated analyst-family net unioned into the selection patterns. The exact
 * BA/DA/PA trio matched only ~15 titles in a 4.5k-job DB; these synonyms
 * roughly triple the pool. Deliberately NOT bare "analyst" — that would drag
 * in finance/security/legal analysts. Widening selection is safe because the
 * eligibility screen + AI scorer still rank/filter: an off-target title
 * scores low and is never auto-queued.
 */
export const ROLE_SYNONYMS: string[] = [
  "business analyst",
  "data analyst",
  "product analyst",
  "business data analyst",
  "analytics",
  "business intelligence",
  "bi analyst",
  "reporting analyst",
  "insights analyst",
  "operations analyst",
  "data analytics",
  "product owner",
  "associate product manager",
  "apm",
  // v7 widening: adjacent families a BA/DA fresher credibly lands. Senior
  // variants ("Senior Product Manager") are blocked by the regex eligibility
  // screen, so LIKE-matching the broad family here is safe.
  "product manager",
  "program analyst",
  "strategy analyst",
  "consulting analyst",
  "associate consultant",
  "business operations",
  "bizops",
  "operations associate",
  "management trainee",
  "growth analyst",
];

/**
 * Title patterns that define "one of my roles": the profile's targetRoles when
 * set (editable in the Profile tab), else the scraper's TARGET_ROLES — always
 * unioned with ROLE_SYNONYMS so adjacent titles ("Reporting Analyst",
 * "BI Analyst") are selected too. Matched with lower(title) LIKE '%…%' so
 * "Junior Business Analyst" and "Business Data Analyst" count.
 */
export function rolePatternsFrom(targetRoles?: string[]): string[] {
  const roles = targetRoles?.length ? targetRoles : TARGET_ROLES;
  return [
    ...new Set(
      [...roles, ...ROLE_SYNONYMS].map((r) => r.toLowerCase().trim()).filter(Boolean)
    ),
  ];
}

function freshStatus(): PipelineStatus {
  return {
    running: false,
    stage: "idle",
    startedAt: null,
    finishedAt: null,
    refresh: null,
    candidates: 0,
    screenedOut: 0,
    toScore: 0,
    scored: 0,
    queued: 0,
    toTailor: 0,
    tailored: 0,
    warning: null,
    error: null,
  };
}

let status: PipelineStatus = freshStatus();

/** Snapshot for the polling endpoint (copy — callers can't mutate state). */
export function getPipelineStatus(): PipelineStatus {
  return { ...status, refresh: status.refresh ? { ...status.refresh } : null };
}

/** Test hook: clear the singleton between test cases. */
export function _resetPipelineForTests(): void {
  status = freshStatus();
}

/**
 * Remote or India-onsite role-title candidate jobs, minus eligibility-blocked
 * ones, unscored first, then newest. The user applies to remote jobs anywhere
 * plus onsite roles in India — geo matching is word-anchored so "Indianapolis"
 * never sneaks in (see geo.ts). Rows never screened before (pre-upgrade
 * fetches) are regex-screened here once and persisted — free, no LLM. Returns
 * the capped id list plus pool sizes for the "X candidates (Y screened out)"
 * UI copy.
 */
export async function selectCandidates(
  bundle: DbBundle,
  limit: number,
  patterns: string[] = rolePatternsFrom()
): Promise<{ ids: number[]; candidates: number; screenedOut: number }> {
  const roleWhere = `(${patterns.map(() => "lower(j.title) LIKE ?").join(" OR ")})`;
  const poolWhere = `(j.remote = 1 OR ${indiaLocationSql("j.location")}) AND ${roleWhere}`;
  const args = patterns.map((p) => `%${p}%`);

  // Lazy backfill: screen pool rows that predate the eligibility columns.
  const unscreened = await bundle.client.execute({
    sql: `SELECT j.id, j.title, j.location, j.description FROM jobs j
          WHERE j.eligibility IS NULL AND ${poolWhere}`,
    args,
  });
  if (unscreened.rows.length) {
    await bundle.client.batch(
      unscreened.rows.map((r) => {
        const row = r as Record<string, unknown>;
        const screen = screenJob({
          title: String(row.title ?? ""),
          location: row.location == null ? null : String(row.location),
          description: row.description == null ? null : String(row.description),
        });
        return {
          sql: "UPDATE jobs SET eligibility = ?, eligibility_reason = ? WHERE id = ?",
          args: [screen.status, screen.reasons.join("; ") || null, row.id as number],
        };
      }),
      "write"
    );
  }

  const countRes = await bundle.client.execute({
    sql: `SELECT
            SUM(CASE WHEN coalesce(j.eligibility, '') != 'blocked' THEN 1 ELSE 0 END) ok,
            SUM(CASE WHEN j.eligibility = 'blocked' THEN 1 ELSE 0 END) blocked
          FROM jobs j WHERE ${poolWhere}`,
    args,
  });
  const candidates = Number(countRes.rows[0]?.ok ?? 0);
  const screenedOut = Number(countRes.rows[0]?.blocked ?? 0);

  const idRes = await bundle.client.execute({
    sql: `SELECT j.id FROM jobs j
          LEFT JOIN job_matches m ON m.job_id = j.id
          WHERE ${poolWhere} AND coalesce(j.eligibility, '') != 'blocked'
          ORDER BY (m.id IS NULL) DESC, coalesce(j.posted_at, j.fetched_at) DESC, j.id DESC
          LIMIT ?`,
    args: [...args, limit],
  });
  return { ids: idRes.rows.map((r) => Number(r.id)), candidates, screenedOut };
}

/** Matches good enough to auto-apply: score ≥ min, not regex-blocked, not
 *  LLM-flagged ineligible (NULL eligibility = unknown → allowed). */
const QUALIFY_WHERE = `
  m.match_score >= ?
  AND (m.eligible IS NULL OR m.eligible = 1)
  AND coalesce(j.eligibility, '') != 'blocked'`;

/** Auto-track qualifying matches not yet on the board: status Saved, an
 *  apply_deadline event (job deadline when known, else 24h out), and a note
 *  saying the pipeline queued it. Existing applications are never touched. */
async function autoQueue(bundle: DbBundle, minScore: number): Promise<number> {
  const res = await bundle.client.execute({
    sql: `SELECT m.job_id id, m.match_score score, j.eligibility, j.eligibility_reason reason,
                 j.deadline deadline
          FROM job_matches m
          JOIN jobs j ON j.id = m.job_id
          LEFT JOIN applications a ON a.job_id = m.job_id
          WHERE a.id IS NULL AND ${QUALIFY_WHERE}
          ORDER BY m.match_score DESC
          LIMIT ?`,
    args: [minScore, AUTO_QUEUE_MAX],
  });

  const now = new Date().toISOString();
  const applyBy = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  let queued = 0;
  for (const r of res.rows) {
    const row = r as Record<string, unknown>;
    const note = [
      `🤖 Auto-queued by pipeline — match score ${Number(row.score)}.`,
      row.eligibility === "review" && row.reason ? `⚠️ Check: ${String(row.reason)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const app = await bundle.db
      .insert(applications)
      .values({
        jobId: Number(row.id),
        status: "Saved",
        notes: note,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning()
      .get();
    if (!app) continue;
    await seedStatusHistory(bundle.db, app.id, "Saved", { source: "pipeline", at: now });
    await createEvent(bundle.db, {
      applicationId: app.id,
      kind: "apply_deadline",
      title: "Apply",
      at: typeof row.deadline === "string" && row.deadline ? row.deadline : applyBy,
      source: "pipeline",
    });
    queued++;
  }
  return queued;
}

/** Qualifying matches with no tailored docs yet, best first, capped. */
async function pickTailorTargets(
  bundle: DbBundle,
  minScore: number,
  max: number
): Promise<number[]> {
  const res = await bundle.client.execute({
    sql: `SELECT m.job_id id FROM job_matches m
          JOIN jobs j ON j.id = m.job_id
          LEFT JOIN tailored_docs t ON t.job_id = m.job_id
          WHERE t.id IS NULL AND ${QUALIFY_WHERE}
          ORDER BY m.match_score DESC
          LIMIT ?`,
    args: [minScore, max],
  });
  return res.rows.map((r) => Number(r.id));
}

/**
 * Run the full pipeline. Resolves with the final status; concurrent calls
 * throw ("already running") so the button/route can 409. Never throws for
 * in-run failures — those land in status.error/status.warning instead.
 */
export async function runPipeline(
  bundle: DbBundle,
  opts: PipelineOpts = {}
): Promise<PipelineStatus> {
  if (status.running) throw new Error("Pipeline already running");

  status = {
    ...freshStatus(),
    running: true,
    stage: "refresh",
    startedAt: new Date().toISOString(),
  };

  try {
    if (opts.refresh !== false) {
      status.refresh = await refresh(bundle, {
        connectors: opts.connectors ?? pipelineConnectors(),
      });
    }

    status.stage = "score";
    const limit = Math.min(Math.max(1, opts.limit ?? SCORE_BATCH_MAX), SCORE_BATCH_MAX);
    const profileRow = await getProfile(bundle.db);
    const patterns = rolePatternsFrom(profileRow?.profile.targetRoles);
    const { ids, candidates, screenedOut } = await selectCandidates(bundle, limit, patterns);
    status.candidates = candidates;
    status.screenedOut = screenedOut;

    const provider = opts.provider !== undefined ? opts.provider : getProvider();
    if (!provider) {
      status.warning = "Scoring skipped: no LLM provider configured (set GEMINI_API_KEY)";
    } else if (!profileRow) {
      status.warning = "Scoring skipped: no resume profile saved";
    } else {
      status.toScore = ids.length;
      for (const id of ids) {
        // One at a time so status.scored is live progress for the poller.
        const scored = await scoreTopN(bundle.db, [id], { provider });
        status.scored += scored.length;
      }
    }

    if (opts.auto !== false) {
      const minScore = opts.minScore ?? AUTO_APPLY_MIN_SCORE;

      // Queue BEFORE tailoring so tailorJob links each doc to its application.
      status.stage = "queue";
      status.queued = await autoQueue(bundle, minScore);

      if (provider && profileRow) {
        status.stage = "tailor";
        const targets = await pickTailorTargets(
          bundle,
          minScore,
          opts.tailorMax ?? AUTO_TAILOR_MAX
        );
        status.toTailor = targets.length;
        for (const id of targets) {
          // Isolate each job — a 429/parse failure skips that job, not the run.
          try {
            const doc = await tailorJob(bundle.db, id, { provider });
            if (doc) status.tailored++;
          } catch (e) {
            console.error(
              `[pipeline] tailor job ${id} failed: ${e instanceof Error ? e.message : String(e)}`
            );
          }
        }
      }
    }

    status.stage = "done";
  } catch (err) {
    status.stage = "error";
    status.error = err instanceof Error ? err.message : String(err);
  } finally {
    status.running = false;
    status.finishedAt = new Date().toISOString();
  }
  return getPipelineStatus();
}
