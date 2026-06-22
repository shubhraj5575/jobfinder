import { Router } from "express";
import { getDb } from "../db/index.ts";
import {
  listAnswers,
  upsertAnswer,
  deleteAnswer,
  seedAnswerBank,
} from "../services/answerBank.ts";

export const answerBankRouter = Router();

// GET /api/answers — all saved application answers.
answerBankRouter.get("/answers", async (_req, res) => {
  res.json(await listAnswers(getDb().db));
});

// POST /api/answers/seed — ensure canonical keys exist.
answerBankRouter.post("/answers/seed", async (_req, res) => {
  res.json({ added: await seedAnswerBank(getDb().db) });
});

// PUT /api/answers/:key — upsert one answer.
answerBankRouter.put("/answers/:key", async (req, res) => {
  const row = await upsertAnswer(getDb().db, {
    key: req.params.key,
    label: req.body?.label,
    value: req.body?.value,
  });
  res.json(row);
});

// DELETE /api/answers/:key
answerBankRouter.delete("/answers/:key", async (req, res) => {
  const ok = await deleteAnswer(getDb().db, req.params.key);
  if (!ok) return res.status(404).json({ error: "Answer not found" });
  res.json({ ok: true });
});
