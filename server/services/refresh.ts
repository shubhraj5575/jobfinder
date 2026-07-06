import type { InValue } from "@libsql/client";
import type { DbBundle } from "../db/index.ts";
import { buildDedupKey, buildMergeKey } from "../connectors/normalize.ts";
import { connectors as defaultConnectors } from "../connectors/registry.ts";
import type { Connector, NormalizedJob } from "../connectors/types.ts";
import { screenJob } from "./eligibility.ts";
import { extractDeadline } from "./deadline.ts";

export interface SourceResult {
  source: string;
  label: string;
  status: "ok" | "skipped" | "error";
  count: number;
  error?: string;
}

export interface RefreshResult {
  sources: SourceResult[];
  /** Distinct dedup keys upserted this run (across all OK sources). */
  totalUpserted: number;
  ranAt: string;
}

interface RefreshOpts {
  connectors?: Connector[];
  /** Injectable clock for deterministic fetched_at in tests. */
  now?: () => string;
}

/** Max rows per `client.batch()` call — keeps each transaction small/fast. */
export const UPSERT_CHUNK_SIZE = 100;

/** Values computed per row before serialization (not on NormalizedJob itself). */
interface RowCtx {
  fetchedAt: string;
  dedupKey: string;
  mergeKey: string;
  eligibility: string;
  eligibilityReason: string | null;
  deadline: string | null;
  deadlineSource: "regex" | "none";
}

/**
 * The single source of truth for the raw upsert: each entry pairs a snake_case
 * column name with the extractor producing its bound value. COLUMNS,
 * placeholders, UPDATE_COLUMNS, and per-row args are all derived from this
 * array, so adding a column is a one-line change that cannot misalign
 * name/value order.
 */
const COLUMN_SPECS: { col: string; val: (j: NormalizedJob, ctx: RowCtx) => InValue }[] = [
  { col: "source", val: (j) => j.source },
  { col: "source_id", val: (j) => j.sourceId },
  { col: "title", val: (j) => j.title },
  { col: "company", val: (j) => j.company },
  { col: "location", val: (j) => j.location },
  { col: "remote", val: (j) => (j.remote ? 1 : 0) },
  { col: "tags", val: (j) => JSON.stringify(j.tags) },
  { col: "category", val: (j) => j.category },
  { col: "employment_type", val: (j) => j.employmentType },
  { col: "salary_min", val: (j) => j.salaryMin },
  { col: "salary_max", val: (j) => j.salaryMax },
  { col: "salary_currency", val: (j) => j.salaryCurrency },
  { col: "salary_raw", val: (j) => j.salaryRaw },
  { col: "url", val: (j) => j.url },
  { col: "description", val: (j) => j.description },
  { col: "posted_at", val: (j) => j.postedAt },
  { col: "fetched_at", val: (_j, ctx) => ctx.fetchedAt },
  { col: "dedup_key", val: (_j, ctx) => ctx.dedupKey },
  { col: "merge_key", val: (_j, ctx) => ctx.mergeKey },
  { col: "eligibility", val: (_j, ctx) => ctx.eligibility },
  { col: "eligibility_reason", val: (_j, ctx) => ctx.eligibilityReason },
  { col: "deadline", val: (_j, ctx) => ctx.deadline },
  { col: "deadline_source", val: (_j, ctx) => ctx.deadlineSource },
];

const COLUMNS = COLUMN_SPECS.map((s) => s.col);

/**
 * Columns refreshed on conflict — everything mutable. Identity columns
 * (source, source_id, dedup_key) are intentionally excluded so they stay put
 * on re-fetch, matching the previous drizzle `.onConflictDoUpdate()` behavior.
 */
const UPDATE_COLUMNS = COLUMNS.filter(
  (c) => c !== "source" && c !== "source_id" && c !== "dedup_key"
);

const INSERT_SQL = `INSERT INTO jobs (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})
  ON CONFLICT(dedup_key) DO UPDATE SET ${UPDATE_COLUMNS.map((c) => `${c} = excluded.${c}`).join(", ")}`;

/** One normalized job reduced to its raw-SQL row shape + its dedup key. */
interface PreparedRow {
  dedupKey: string;
  args: InValue[];
}

/** Normalize one fetched job exactly as before: dedup/merge keys + eligibility screen. */
function prepareRow(j: NormalizedJob, fetchedAt: string): PreparedRow {
  const dedupKey = buildDedupKey({ company: j.company, title: j.title, url: j.url });
  const mergeKey = buildMergeKey({ company: j.company, title: j.title });
  // Free regex eligibility pre-screen — 'blocked' rows never reach the LLM.
  const screen = screenJob({ title: j.title, location: j.location, description: j.description });
  // Regex deadline scanning is deterministic from the posting text and runs
  // before scoring; the LLM only fills rows where this found nothing.
  const deadline = extractDeadline(j.description, j.postedAt);
  const ctx: RowCtx = {
    fetchedAt,
    dedupKey,
    mergeKey,
    eligibility: screen.status,
    eligibilityReason: screen.reasons.join("; ") || null,
    deadline: deadline.deadline,
    deadlineSource: deadline.source,
  };
  return { dedupKey, args: COLUMN_SPECS.map((s) => s.val(j, ctx)) };
}

/**
 * Fetch every enabled connector, normalize, and upsert into the DB. Each
 * source is isolated: a disabled source is "skipped", a throwing source is
 * "error", and neither stops the rest. Re-running is idempotent (upsert on
 * dedup_key). Rows are batched via raw `client.batch()` in chunks of
 * UPSERT_CHUNK_SIZE for performance against remote (Turso) databases.
 *
 * Partial-write semantics: each chunk is its own transaction, so a connector
 * that errors mid-run may have already committed earlier chunks. Those rows
 * are individually complete (all columns written) and self-heal on the next
 * refresh via the upsert. `count`/`totalUpserted` credit only connectors that
 * finished all their chunks — an errored connector reports count 0 even if
 * some of its chunks landed.
 */
export async function refresh(
  bundle: DbBundle,
  opts: RefreshOpts = {}
): Promise<RefreshResult> {
  const { client } = bundle;
  const list = opts.connectors ?? defaultConnectors;
  const fetchedAt = (opts.now ?? (() => new Date().toISOString()))();
  const sources: SourceResult[] = [];
  const upsertedKeys = new Set<string>();

  for (const connector of list) {
    if (!connector.enabled()) {
      sources.push({ source: connector.name, label: connector.label, status: "skipped", count: 0 });
      continue;
    }
    try {
      const fetched = await connector.fetch();

      // In-memory dedupe by dedupKey, last-wins, before writing.
      const byKey = new Map<string, PreparedRow>();
      for (const j of fetched) {
        const row = prepareRow(j, fetchedAt);
        byKey.set(row.dedupKey, row);
      }
      const rows = [...byKey.values()];

      for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
        const chunk = rows.slice(i, i + UPSERT_CHUNK_SIZE);
        await client.batch(
          chunk.map((row) => ({ sql: INSERT_SQL, args: row.args })),
          "write"
        );
      }

      for (const key of byKey.keys()) upsertedKeys.add(key);
      sources.push({
        source: connector.name,
        label: connector.label,
        status: "ok",
        count: byKey.size,
      });
    } catch (err) {
      sources.push({
        source: connector.name,
        label: connector.label,
        status: "error",
        count: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { sources, totalUpserted: upsertedKeys.size, ranAt: fetchedAt };
}
