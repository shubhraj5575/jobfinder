import { Router } from "express";
import { eq, desc } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { applications, jobs, APPLICATION_STATUSES, type ApplicationStatus } from "../db/schema.ts";

export const applicationsRouter = Router();

function isStatus(v: unknown): v is ApplicationStatus {
  return typeof v === "string" && (APPLICATION_STATUSES as readonly string[]).includes(v);
}

// GET /api/applications — every tracked job with its job details (Kanban data).
applicationsRouter.get("/applications", async (_req, res) => {
  const { db } = getDb();
  const rows = await db
    .select()
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .orderBy(desc(applications.updatedAt))
    .all();
  res.json(rows.map((r) => ({ ...r.applications, job: r.jobs })));
});

// POST /api/applications { jobId, status?, notes? } — start tracking a job.
// jobId is unique, so re-saving an already-tracked job returns the existing row.
applicationsRouter.post("/applications", async (req, res) => {
  const { db } = getDb();
  const jobId = Number(req.body?.jobId);
  if (!Number.isFinite(jobId)) return res.status(400).json({ error: "jobId required" });

  const job = await db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  if (!job) return res.status(404).json({ error: "Job not found" });

  const existing = await db.select().from(applications).where(eq(applications.jobId, jobId)).get();
  if (existing) return res.status(200).json(existing);

  const status: ApplicationStatus = isStatus(req.body?.status) ? req.body.status : "Saved";
  const now = new Date().toISOString();
  const row = await db
    .insert(applications)
    .values({
      jobId,
      status,
      notes: typeof req.body?.notes === "string" ? req.body.notes : null,
      appliedAt: status === "Applied" ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  res.status(201).json(row);
});

// PATCH /api/applications/:id { status?, notes? } — move column / edit notes.
applicationsRouter.patch("/applications/:id", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const current = await db.select().from(applications).where(eq(applications.id, id)).get();
  if (!current) return res.status(404).json({ error: "Application not found" });

  const now = new Date().toISOString();
  const patch: Partial<typeof applications.$inferInsert> = { updatedAt: now };

  if (req.body?.status !== undefined) {
    if (!isStatus(req.body.status)) return res.status(400).json({ error: "Invalid status" });
    patch.status = req.body.status;
    // Stamp appliedAt the first time it reaches Applied.
    if (req.body.status === "Applied" && !current.appliedAt) patch.appliedAt = now;
  }
  if (req.body?.notes !== undefined) {
    patch.notes = typeof req.body.notes === "string" ? req.body.notes : null;
  }

  const row = await db
    .update(applications)
    .set(patch)
    .where(eq(applications.id, id))
    .returning()
    .get();
  res.json(row);
});

// DELETE /api/applications/:id — stop tracking.
applicationsRouter.delete("/applications/:id", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const removed = await db.delete(applications).where(eq(applications.id, id)).returning().get();
  if (!removed) return res.status(404).json({ error: "Application not found" });
  res.json({ ok: true });
});

// GET /api/stats — pipeline counts, applications over time, response rate.
applicationsRouter.get("/stats", async (_req, res) => {
  const { client } = getDb();
  const byStatusRows = (
    await client.execute("SELECT status, COUNT(*) n FROM applications GROUP BY status")
  ).rows;

  const byStatus: Record<string, number> = {};
  for (const s of APPLICATION_STATUSES) byStatus[s] = 0;
  for (const r of byStatusRows) byStatus[String(r.status)] = Number(r.n);

  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);

  const overTime = (
    await client.execute(
      `SELECT substr(applied_at, 1, 10) AS date, COUNT(*) n
       FROM applications WHERE applied_at IS NOT NULL
       GROUP BY date ORDER BY date`
    )
  ).rows.map((r) => ({ date: r.date, n: Number(r.n) }));

  // Response rate = applications that advanced past Applied / total applied-out.
  const appliedOut =
    byStatus.Applied + byStatus.Interviewing + byStatus.Offer + byStatus.Rejected;
  const responses = byStatus.Interviewing + byStatus.Offer + byStatus.Rejected;
  const responseRate = appliedOut > 0 ? responses / appliedOut : 0;

  res.json({ byStatus, total, overTime, appliedOut, responses, responseRate });
});
