import { Router } from "express";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { jobs, applications } from "../db/schema.ts";
import { refresh } from "../services/refresh.ts";
import { searchJobs } from "../services/search.ts";
import { connectors } from "../connectors/registry.ts";
import { getMatchesFor, getMatch } from "../services/scoring.ts";
import { llmStatus } from "../services/llm/index.ts";

export const jobsRouter = Router();

// GET /api/search — filtered, paginated job list. Cross-source duplicates are
// collapsed into one entry (with a `sources` array) by the search service.
// Cached match scores are attached read-time via a separate query (no LLM call,
// preserving the collapse invariant — search itself is untouched).
jobsRouter.get("/search", async (req, res) => {
  const { db } = getDb();
  const result = await searchJobs(db, req.query as Record<string, unknown>);
  const matches = await getMatchesFor(db, result.jobs.map((j) => j.id));
  res.json({
    ...result,
    jobs: result.jobs.map((j) => ({ ...j, match: matches.get(j.id) ?? null })),
  });
});

// GET /api/meta — facets to populate filter controls, reflecting real data.
jobsRouter.get("/meta", async (_req, res) => {
  const { client } = getDb();
  // Count collapsed groups (distinct merge_key, NULL-guarded) so source counts and
  // the total line up with what /search returns after cross-source collapse.
  const groupExpr = "COUNT(DISTINCT coalesce(merge_key, 'id:' || id))";
  const sources = (
    await client.execute(`SELECT source, ${groupExpr} n FROM jobs GROUP BY source ORDER BY n DESC`)
  ).rows.map((r) => ({ source: r.source, n: Number(r.n) }));
  const categories = (
    await client.execute(
      "SELECT category, COUNT(*) n FROM jobs WHERE category IS NOT NULL GROUP BY category ORDER BY n DESC LIMIT 40"
    )
  ).rows.map((r) => ({ category: r.category, n: Number(r.n) }));
  const employmentTypes = (
    await client.execute(
      "SELECT employment_type AS employmentType, COUNT(*) n FROM jobs WHERE employment_type IS NOT NULL GROUP BY employment_type ORDER BY n DESC"
    )
  ).rows.map((r) => ({ employmentType: r.employmentType, n: Number(r.n) }));
  const tags = (
    await client.execute(
      "SELECT je.value AS tag, COUNT(*) n FROM jobs, json_each(jobs.tags) je GROUP BY je.value ORDER BY n DESC LIMIT 60"
    )
  ).rows.map((r) => ({ tag: r.tag, n: Number(r.n) }));
  const total = Number(
    (await client.execute(`SELECT ${groupExpr} total FROM jobs`)).rows[0]?.total ?? 0
  );
  res.json({
    total,
    sources,
    categories,
    employmentTypes,
    tags,
    registry: connectors.map((c) => ({ name: c.name, label: c.label, enabled: c.enabled() })),
    llm: llmStatus(),
  });
});

// GET /api/jobs/:id — one job plus its tracking row (if any) + cached match.
jobsRouter.get("/jobs/:id", async (req, res) => {
  const { db, client } = getDb();
  const id = Number(req.params.id);
  const job = await db.select().from(jobs).where(eq(jobs.id, id)).get();
  if (!job) return res.status(404).json({ error: "Job not found" });
  // Surface the full cross-source group so the single-job shape matches /search.
  const groupKey = job.mergeKey ?? `id:${job.id}`;
  const srcRes = await client.execute({
    sql: "SELECT group_concat(DISTINCT source) s FROM jobs WHERE coalesce(merge_key, 'id:' || id) = ?",
    args: [groupKey],
  });
  const s = srcRes.rows[0]?.s as string | null | undefined;
  const sources = s ? s.split(",") : [job.source];
  const application = await db
    .select()
    .from(applications)
    .where(eq(applications.jobId, id))
    .get();
  res.json({
    job: { ...job, sources },
    application: application ?? null,
    match: await getMatch(db, id),
  });
});

// POST /api/refresh — pull all enabled sources now.
jobsRouter.post("/refresh", async (_req, res) => {
  const { db } = getDb();
  const result = await refresh(db);
  res.json(result);
});
