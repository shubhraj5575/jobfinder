import type { DbBundle } from "../db/index.ts";
import { resumeProfile } from "../db/schema.ts";
import { TARGET_ROLES } from "../connectors/jobspy.config.ts";
import type { Connector } from "../connectors/types.ts";
import { refresh, type RefreshResult } from "./refresh.ts";
import { scoreTopN, SCORE_BATCH_MAX } from "./scoring.ts";
import { getProvider, type LlmProvider } from "./llm/index.ts";

/**
 * The one-click pipeline: refresh sources → pick remote jobs matching the
 * target roles (unscored first) → AI-score them against the resume profile.
 * State lives in a module-level singleton the UI polls; the run itself is a
 * plain promise so nothing is lost if the client navigates away mid-run.
 */

export type PipelineStage = "idle" | "refresh" | "score" | "done" | "error";

export interface PipelineStatus {
  running: boolean;
  stage: PipelineStage;
  startedAt: string | null;
  finishedAt: string | null;
  refresh: RefreshResult | null;
  /** Remote role-matching jobs in the DB (the selection pool). */
  candidates: number;
  /** How many of those this run will score (≤ SCORE_BATCH_MAX). */
  toScore: number;
  /** Scores completed so far this run (live). */
  scored: number;
  /** Non-fatal reason scoring was skipped (no provider / no profile). */
  warning: string | null;
  error: string | null;
}

export interface PipelineOpts {
  /** Fetch all sources first (default true). false = score-only run. */
  refresh?: boolean;
  /** Max jobs to score this run; clamped to SCORE_BATCH_MAX. */
  limit?: number;
  /** Injectable for tests — passed through to refresh(). */
  connectors?: Connector[];
  /** Injectable for tests — passed through to scoring. */
  provider?: LlmProvider | null;
}

/**
 * Title patterns that define "one of my roles". Derived from the scraper's
 * TARGET_ROLES plus close variants the profile targets; matched with
 * lower(title) LIKE '%…%' so "Senior Product Manager" counts.
 */
export const ROLE_TITLE_PATTERNS: string[] = [
  ...new Set(
    [...TARGET_ROLES, "Product Owner", "Product Analyst"].map((r) => r.toLowerCase())
  ),
];

function freshStatus(): PipelineStatus {
  return {
    running: false,
    stage: "idle",
    startedAt: null,
    finishedAt: null,
    refresh: null,
    candidates: 0,
    toScore: 0,
    scored: 0,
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
 * Remote + role-title candidate jobs, unscored first, then newest. Returns the
 * capped id list plus the total pool size (for "X candidates" UI copy).
 */
export async function selectCandidates(
  bundle: DbBundle,
  limit: number
): Promise<{ ids: number[]; candidates: number }> {
  const where = `j.remote = 1 AND (${ROLE_TITLE_PATTERNS.map(() => "lower(j.title) LIKE ?").join(" OR ")})`;
  const args = ROLE_TITLE_PATTERNS.map((p) => `%${p}%`);

  const countRes = await bundle.client.execute({
    sql: `SELECT COUNT(*) n FROM jobs j WHERE ${where}`,
    args,
  });
  const candidates = Number(countRes.rows[0]?.n ?? 0);

  const idRes = await bundle.client.execute({
    sql: `SELECT j.id FROM jobs j
          LEFT JOIN job_matches m ON m.job_id = j.id
          WHERE ${where}
          ORDER BY (m.id IS NULL) DESC, coalesce(j.posted_at, j.fetched_at) DESC, j.id DESC
          LIMIT ?`,
    args: [...args, limit],
  });
  return { ids: idRes.rows.map((r) => Number(r.id)), candidates };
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
      status.refresh = await refresh(bundle.db, { connectors: opts.connectors });
    }

    status.stage = "score";
    const limit = Math.min(Math.max(1, opts.limit ?? SCORE_BATCH_MAX), SCORE_BATCH_MAX);
    const { ids, candidates } = await selectCandidates(bundle, limit);
    status.candidates = candidates;

    const provider = opts.provider !== undefined ? opts.provider : getProvider();
    const hasProfile = !!(await bundle.db.select().from(resumeProfile).limit(1).get())?.profile;
    if (!provider) {
      status.warning = "Scoring skipped: no LLM provider configured (set GEMINI_API_KEY)";
    } else if (!hasProfile) {
      status.warning = "Scoring skipped: no resume profile saved";
    } else {
      status.toScore = ids.length;
      for (const id of ids) {
        // One at a time so status.scored is live progress for the poller.
        const scored = await scoreTopN(bundle.db, [id], { provider });
        status.scored += scored.length;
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
