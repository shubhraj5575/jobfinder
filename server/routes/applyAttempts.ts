import { createReadStream } from "node:fs";
import { Router } from "express";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { applications, applyAttempts, APPLY_ATTEMPT_STATUSES, jobs, type ApplyAttemptStatus } from "../db/schema.ts";
import { atsFromUrl } from "../services/apply/detect.ts";
import { createApplyAttempt } from "../services/apply/worker.ts";

export const applyAttemptsRouter = Router();

function isStatus(v: unknown): v is ApplyAttemptStatus {
  return typeof v === "string" && (APPLY_ATTEMPT_STATUSES as readonly string[]).includes(v);
}

applyAttemptsRouter.post("/applications/:id/apply-attempts", async (req, res) => {
  const { db } = getDb();
  const applicationId = Number(req.params.id);
  const row = await db
    .select()
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(eq(applications.id, applicationId))
    .get();
  if (!row) return res.status(404).json({ error: "Application not found" });
  const applyUrl = typeof req.body?.applyUrl === "string" ? req.body.applyUrl : row.jobs.url;
  const atsType = atsFromUrl(applyUrl);
  if (!atsType) return res.status(400).json({ error: "Unsupported ATS host" });
  const attempt = await createApplyAttempt(db, { applicationId, atsType, applyUrl });
  res.status(201).json(attempt);
});

applyAttemptsRouter.get("/apply-attempts", async (req, res) => {
  const { db } = getDb();
  const status = req.query.status;
  const applicationId = req.query.applicationId != null ? Number(req.query.applicationId) : null;
  const filters = [];
  if (isStatus(status)) filters.push(eq(applyAttempts.status, status));
  if (applicationId != null && Number.isFinite(applicationId)) {
    filters.push(eq(applyAttempts.applicationId, applicationId));
  }
  const query = db.select().from(applyAttempts);
  const rows = filters.length
    ? await query.where(and(...filters)).orderBy(desc(applyAttempts.updatedAt)).limit(100).all()
    : await query.orderBy(desc(applyAttempts.updatedAt)).limit(100).all();
  res.json(rows);
});

applyAttemptsRouter.get("/apply-attempts/:id", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const row = await db.select().from(applyAttempts).where(eq(applyAttempts.id, id)).get();
  if (!row) return res.status(404).json({ error: "Apply attempt not found" });
  res.json(row);
});

applyAttemptsRouter.get("/apply-attempts/:id/screenshot", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const row = await db.select().from(applyAttempts).where(eq(applyAttempts.id, id)).get();
  if (!row?.screenshotPath) return res.status(404).json({ error: "Screenshot not found" });
  res.setHeader("Content-Type", "image/png");
  createReadStream(row.screenshotPath).on("error", () => res.sendStatus(404)).pipe(res);
});

applyAttemptsRouter.post("/apply-attempts/:id/approve", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const row = await db
    .update(applyAttempts)
    .set({ status: "approved", updatedAt: new Date().toISOString() })
    .where(eq(applyAttempts.id, id))
    .returning()
    .get();
  if (!row) return res.status(404).json({ error: "Apply attempt not found" });
  res.json(row);
});

applyAttemptsRouter.post("/apply-attempts/:id/cancel", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const row = await db
    .update(applyAttempts)
    .set({ status: "cancelled", updatedAt: new Date().toISOString() })
    .where(eq(applyAttempts.id, id))
    .returning()
    .get();
  if (!row) return res.status(404).json({ error: "Apply attempt not found" });
  res.json(row);
});
