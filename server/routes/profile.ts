import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/index.ts";
import { getProfile, saveProfile } from "../services/profile.ts";
import { seedAnswerBank } from "../services/answerBank.ts";
import { classifyError, commitMergedProfile, syncResumeProfile } from "../services/resumeParse.ts";
import { getProvider } from "../services/llm/index.ts";

export const profileRouter = Router();

// GET /api/profile — the saved resume profile (null if none yet).
profileRouter.get("/profile", async (_req, res) => {
  const { db } = getDb();
  res.json(await getProfile(db));
});

// PUT /api/profile — validate + save the profile; also seed the answer bank.
profileRouter.put("/profile", async (req, res) => {
  const { db } = getDb();
  try {
    const input = req.body?.profile ?? req.body;
    const saved = await saveProfile(db, input);
    await seedAnswerBank(db); // ensure canonical answer keys exist
    res.json(saved);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return res.status(400).json({ error: "Invalid profile", issues: e.issues });
    }
    throw e;
  }
});

// POST /api/profile/sync-resume — two modes:
//  - {dryRun?} : extract + parse the resume PDF (one LLM call), merge with the
//    existing profile; save unless dryRun. 503 when no LLM provider.
//  - {merged}  : confirm path — persist the previewed merged profile exactly
//    as approved (validated, NO LLM call; a re-parse could differ from what
//    the user saw and would double quota).
// Errors: 422 (friendly) when the LLM output fails profile validation; 500
// with the underlying message when the PDF is missing/unreadable.
profileRouter.post("/profile/sync-resume", async (req, res) => {
  const { db } = getDb();
  try {
    if (req.body?.merged != null) {
      return res.json(await commitMergedProfile(db, req.body.merged));
    }
    const provider = getProvider();
    if (!provider) {
      return res
        .status(503)
        .json({ error: "No LLM provider configured (set GEMINI_API_KEY or another provider key)" });
    }
    const dryRun = Boolean(req.body?.dryRun);
    res.json(await syncResumeProfile(db, { dryRun, provider }));
  } catch (e) {
    const { status, message } = classifyError(e);
    res.status(status).json({ error: message });
  }
});
