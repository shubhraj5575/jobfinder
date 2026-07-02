import type { DbHandle } from "../db/index.ts";
import { jobs } from "../db/schema.ts";
import { buildDedupKey, buildMergeKey } from "../connectors/normalize.ts";
import { connectors as defaultConnectors } from "../connectors/registry.ts";
import type { Connector, NormalizedJob } from "../connectors/types.ts";
import { screenJob } from "./eligibility.ts";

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

/** Upsert one normalized job, keyed on dedup_key. Idempotent re-fetch. */
async function upsert(db: DbHandle, j: NormalizedJob, fetchedAt: string): Promise<string> {
  const dedupKey = buildDedupKey({ company: j.company, title: j.title, url: j.url });
  const mergeKey = buildMergeKey({ company: j.company, title: j.title });
  // Free regex eligibility pre-screen — 'blocked' rows never reach the LLM.
  const screen = screenJob({ title: j.title, location: j.location, description: j.description });
  const eligibilityReason = screen.reasons.join("; ") || null;
  await db.insert(jobs)
    .values({
      source: j.source,
      sourceId: j.sourceId,
      title: j.title,
      company: j.company,
      location: j.location,
      remote: j.remote,
      tags: j.tags,
      category: j.category,
      employmentType: j.employmentType,
      salaryMin: j.salaryMin,
      salaryMax: j.salaryMax,
      salaryCurrency: j.salaryCurrency,
      salaryRaw: j.salaryRaw,
      url: j.url,
      description: j.description,
      postedAt: j.postedAt,
      fetchedAt,
      dedupKey,
      mergeKey,
      eligibility: screen.status,
      eligibilityReason,
    })
    .onConflictDoUpdate({
      target: jobs.dedupKey,
      set: {
        // Refresh mutable fields + the fetch timestamp; identity stays put.
        title: j.title,
        company: j.company,
        location: j.location,
        remote: j.remote,
        tags: j.tags,
        category: j.category,
        employmentType: j.employmentType,
        salaryMin: j.salaryMin,
        salaryMax: j.salaryMax,
        salaryCurrency: j.salaryCurrency,
        salaryRaw: j.salaryRaw,
        url: j.url,
        description: j.description,
        postedAt: j.postedAt,
        fetchedAt,
        // company/title can change on re-fetch → keep merge_key in lockstep.
        mergeKey,
        // JD text can change on re-fetch → re-screen eligibility in lockstep too.
        eligibility: screen.status,
        eligibilityReason,
      },
    })
    .run();
  return dedupKey;
}

/**
 * Fetch every enabled connector, normalize, and upsert into `db`. Each source
 * is isolated: a disabled source is "skipped", a throwing source is "error",
 * and neither stops the rest. Re-running is idempotent (upsert on dedup_key).
 */
export async function refresh(
  db: DbHandle,
  opts: RefreshOpts = {}
): Promise<RefreshResult> {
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
      const seen = new Set<string>();
      for (const j of fetched) {
        const key = await upsert(db, j, fetchedAt);
        seen.add(key);
        upsertedKeys.add(key);
      }
      sources.push({
        source: connector.name,
        label: connector.label,
        status: "ok",
        count: seen.size,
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
