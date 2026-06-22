import {
  and,
  or,
  eq,
  like,
  gte,
  isNotNull,
  inArray,
  desc,
  sql,
  getTableColumns,
  type SQL,
} from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import { jobs, applications } from "../db/schema.ts";

/** Build the WHERE condition for /search from query params. */
export function buildJobWhere(q: Record<string, unknown>): SQL | undefined {
  const conds: SQL[] = [];

  const kw = typeof q.q === "string" ? q.q.trim() : "";
  if (kw) {
    const pat = `%${kw}%`;
    conds.push(
      or(like(jobs.title, pat), like(jobs.company, pat), like(jobs.description, pat))!
    );
  }

  const sources = csv(q.sources);
  if (sources.length) conds.push(inArray(jobs.source, sources));

  const category = str(q.category);
  if (category) conds.push(eq(jobs.category, category));

  const employmentType = str(q.employmentType);
  if (employmentType) conds.push(eq(jobs.employmentType, employmentType));

  const location = str(q.location);
  if (location) conds.push(like(jobs.location, `%${location}%`));

  if (q.remote === "true") conds.push(eq(jobs.remote, true));
  if (q.remote === "false") conds.push(eq(jobs.remote, false));

  const since = Number(q.since);
  if (Number.isFinite(since) && since > 0) {
    const cutoff = new Date(Date.now() - since * 86_400_000).toISOString();
    conds.push(gte(jobs.postedAt, cutoff));
  }

  if (q.hasSalary === "true") {
    conds.push(
      or(isNotNull(jobs.salaryMin), isNotNull(jobs.salaryMax), isNotNull(jobs.salaryRaw))!
    );
  }

  for (const tag of csv(q.tags)) {
    conds.push(
      sql`EXISTS (SELECT 1 FROM json_each(${jobs.tags}) je WHERE je.value = ${tag})`
    );
  }

  return conds.length ? and(...conds) : undefined;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}
function csv(v: unknown): string[] {
  if (typeof v !== "string") return [];
  return v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface SearchResult {
  jobs: (typeof jobs.$inferSelect & { sources: string[] })[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Filtered, paginated search that collapses cross-source duplicates at read time.
 * Rows are grouped by COALESCE(merge_key, 'id:'||id) — the COALESCE keeps any
 * NULL-keyed row (legacy/partial write) as its own group instead of folding all
 * NULLs together. Each group's representative is its richest row (has-salary*2 +
 * has-description), surfaced via SQLite's single-MAX bare-column rule, and every
 * contributing source is aggregated into `sources`. Filters apply BEFORE grouping,
 * so narrowing to one source shows that source's listings.
 */
export async function searchJobs(
  db: DbHandle,
  q: Record<string, unknown>
): Promise<SearchResult> {
  const where = buildJobWhere(q);
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
  const offset = Math.max(Number(q.offset) || 0, 0);

  const groupKey = sql`coalesce(${jobs.mergeKey}, 'id:' || ${jobs.id})`;

  const rows = await db
    .select({
      ...getTableColumns(jobs),
      // EXACTLY ONE max/min in this query: SQLite then fills the bare columns
      // above from the row that holds this max (the representative listing). The
      // tracked-bonus (4) dominates the richness scale (max non-tracked = 2+1=3),
      // so if any row in the group is tracked it wins representativeness — keeping
      // the returned `id` equal to the tracked applications.job_id across refreshes
      // (otherwise a richer sibling row would flip the id and "untrack" the card).
      // Do NOT add a second min/max — it would make the bare columns arbitrary.
      richness: sql<number>`max(
        (CASE WHEN ${applications.id} IS NOT NULL THEN 4 ELSE 0 END)
        + (${jobs.salaryMin} IS NOT NULL OR ${jobs.salaryMax} IS NOT NULL OR ${jobs.salaryRaw} IS NOT NULL) * 2
        + (${jobs.description} IS NOT NULL AND length(trim(${jobs.description})) > 0)
      )`,
      sourceList: sql<string>`group_concat(distinct ${jobs.source})`,
    })
    .from(jobs)
    // 1:0..1 join (applications.job_id is unique) → no row fan-out, so
    // group_concat(distinct source) and the group count stay correct.
    .leftJoin(applications, eq(applications.jobId, jobs.id))
    .where(where)
    .groupBy(groupKey)
    .orderBy(desc(jobs.postedAt), desc(jobs.fetchedAt))
    .limit(limit)
    .offset(offset)
    .all();

  const [{ total }] = await db
    .select({ total: sql<number>`count(distinct ${groupKey})` })
    .from(jobs)
    .where(where)
    .all();

  const results = rows.map(({ richness: _richness, sourceList, ...job }) => ({
    ...job,
    sources: sourceList ? sourceList.split(",") : [job.source],
  }));

  return { jobs: results, total, limit, offset };
}
