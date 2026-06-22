import { Router } from "express";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { jobs } from "../db/schema.ts";
import { tailorJob, getLatestTailored } from "../services/tailoring.ts";
import { getProvider } from "../services/llm/index.ts";
import { getProfile } from "../services/profile.ts";

export const tailoringRouter = Router();

// POST /api/jobs/:id/tailor — generate a tailored resume + cover letter (button-
// gated; never auto-submits anywhere). 409 when no provider/profile.
tailoringRouter.post("/jobs/:id/tailor", async (req, res) => {
  const { db } = getDb();
  if (!getProvider()) return res.status(409).json({ error: "No LLM provider configured (set GEMINI_API_KEY)" });
  if (!(await getProfile(db))) return res.status(409).json({ error: "No resume profile saved" });
  const id = Number(req.params.id);
  if (!(await db.select().from(jobs).where(eq(jobs.id, id)).get())) {
    return res.status(404).json({ error: "Job not found" });
  }
  const doc = await tailorJob(db, id);
  res.json({ doc });
});

// GET /api/jobs/:id/tailor — latest stored tailored doc (no LLM).
tailoringRouter.get("/jobs/:id/tailor", async (req, res) => {
  const { db } = getDb();
  res.json({ doc: await getLatestTailored(db, Number(req.params.id)) });
});
