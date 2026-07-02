import { Router } from "express";
import { getDb } from "../db/index.ts";
import { runPipeline, getPipelineStatus } from "../services/pipeline.ts";

export const pipelineRouter = Router();

// POST /api/pipeline/run { refresh?, limit? } — kick off the full pipeline
// (fetch remote PM/AI-PM/BA jobs → AI-score vs resume). Returns 202 + initial
// status immediately; the client polls /pipeline/status for progress.
pipelineRouter.post("/pipeline/run", async (req, res) => {
  if (getPipelineStatus().running) {
    return res.status(409).json({ error: "Pipeline already running", status: getPipelineStatus() });
  }
  const opts = {
    refresh: req.body?.refresh !== false,
    limit: Number.isFinite(Number(req.body?.limit)) ? Number(req.body.limit) : undefined,
  };
  // Fire-and-forget: progress + errors land in the status singleton the UI polls.
  runPipeline(getDb(), opts).catch(() => {});
  res.status(202).json({ started: true, status: getPipelineStatus() });
});

// GET /api/pipeline/status — poll target for the progress banner.
pipelineRouter.get("/pipeline/status", (_req, res) => {
  res.json(getPipelineStatus());
});
