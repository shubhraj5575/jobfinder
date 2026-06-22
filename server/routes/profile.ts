import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/index.ts";
import { getProfile, saveProfile } from "../services/profile.ts";
import { seedAnswerBank } from "../services/answerBank.ts";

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
