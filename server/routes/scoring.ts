import { Router } from "express";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { jobs } from "../db/schema.ts";
import { scoreJob, scoreTopN, getMatch, listMatches } from "../services/scoring.ts";
import { getProvider } from "../services/llm/index.ts";
import { getProfile } from "../services/profile.ts";

export const scoringRouter = Router();

/** Guard shared by the scoring endpoints: returns an error string or null. */
async function precheck(db: ReturnType<typeof getDb>["db"]): Promise<string | null> {
  if (!getProvider()) return "No LLM provider configured (set GEMINI_API_KEY)";
  if (!(await getProfile(db))) return "No resume profile saved";
  return null;
}

// POST /api/jobs/:id/score — score one job now (lazy; never during refresh).
scoringRouter.post("/jobs/:id/score", async (req, res) => {
  const { db } = getDb();
  const err = await precheck(db);
  if (err) return res.status(409).json({ error: err });
  const id = Number(req.params.id);
  if (!(await db.select().from(jobs).where(eq(jobs.id, id)).get())) {
    return res.status(404).json({ error: "Job not found" });
  }
  const force = req.query.force === "true" || req.body?.force === true;
  const match = await scoreJob(db, id, { force });
  res.json({ match });
});

// GET /api/jobs/:id/score — cached match only (no LLM call).
scoringRouter.get("/jobs/:id/score", async (req, res) => {
  const { db } = getDb();
  res.json({ match: await getMatch(db, Number(req.params.id)) });
});

// POST /api/score/batch { jobIds: number[] } — score up to SCORE_BATCH_MAX.
scoringRouter.post("/score/batch", async (req, res) => {
  const { db } = getDb();
  const err = await precheck(db);
  if (err) return res.status(409).json({ error: err });
  const ids = Array.isArray(req.body?.jobIds)
    ? req.body.jobIds.map(Number).filter(Number.isFinite)
    : [];
  const matches = await scoreTopN(db, ids);
  res.json({ scored: matches.length, matches });
});

// GET /api/matches?limit=50 — scored jobs the user can actually apply to,
// best first. Regex-blocked and LLM-ineligible listings are hidden.
scoringRouter.get("/matches", async (req, res) => {
  const { db } = getDb();
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const out = await listMatches(db, limit);
  res.json({ total: out.length, jobs: out });
});
