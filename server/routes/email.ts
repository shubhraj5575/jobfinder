import { Router } from "express";
import { desc, eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { applications, emails, emailSyncState } from "../db/schema.ts";
import { recordStatusChange } from "../services/applicationEvents.ts";
import {
  canMoveEmailStatus,
  targetStatusForEmail,
} from "../services/email/ingest.ts";
import { gmailConfigured } from "../services/email/transport.ts";
import { syncGmail } from "../services/email/sync.ts";

export const emailRouter = Router();

emailRouter.get("/email/status", async (_req, res) => {
  const { db, client } = getDb();
  const sync = await db.select().from(emailSyncState).all();
  const counts = (
    await client.execute(`
      SELECT
        COUNT(*) total,
        SUM(CASE WHEN needs_review = 1 THEN 1 ELSE 0 END) review
      FROM emails
    `)
  ).rows[0] as { total?: number; review?: number };
  res.json({
    configured: gmailConfigured(),
    dailyScheduled: gmailConfigured() && Boolean(process.env.CRON_SECRET),
    autoMove: process.env.EMAIL_AUTO_MOVE !== "0",
    sync,
    counts: {
      total: Number(counts?.total ?? 0),
      review: Number(counts?.review ?? 0),
    },
  });
});

emailRouter.post("/email/poll", async (_req, res) => {
  if (!gmailConfigured()) {
    return res.status(503).json({ error: "Gmail credentials are not configured" });
  }
  const result = await syncGmail(getDb());
  res.json(result);
});

emailRouter.get("/emails", async (req, res) => {
  const { db } = getDb();
  const filter = typeof req.query.filter === "string" ? req.query.filter : "review";
  const rows =
    filter === "all"
      ? await db.select().from(emails).orderBy(desc(emails.receivedAt)).limit(100).all()
      : await db
          .select()
          .from(emails)
          .where(filter === "rejection" ? eq(emails.classification, "rejection") : eq(emails.needsReview, true))
          .orderBy(desc(emails.receivedAt))
          .limit(100)
          .all();
  res.json(rows);
});

emailRouter.post("/emails/:id/link", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const applicationId = Number(req.body?.applicationId);
  if (!Number.isFinite(id) || !Number.isFinite(applicationId)) {
    return res.status(400).json({ error: "email id and applicationId required" });
  }
  const email = await db.select().from(emails).where(eq(emails.id, id)).get();
  if (!email) return res.status(404).json({ error: "Email not found" });
  const app = await db.select().from(applications).where(eq(applications.id, applicationId)).get();
  if (!app) return res.status(404).json({ error: "Application not found" });

  if (req.body?.move) {
    const target = targetStatusForEmail(email.classification);
    if (target && canMoveEmailStatus(app.status, target)) {
      await recordStatusChange(db, app.id, target, {
        source: "email",
        note: email.subject,
        at: email.receivedAt,
      });
    }
  }

  const updated = await db
    .update(emails)
    .set({ matchedApplicationId: applicationId, needsReview: false })
    .where(eq(emails.id, id))
    .returning()
    .get();
  res.json(updated);
});

emailRouter.post("/emails/:id/dismiss", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid email id" });
  const updated = await db
    .update(emails)
    .set({ needsReview: false })
    .where(eq(emails.id, id))
    .returning()
    .get();
  if (!updated) return res.status(404).json({ error: "Email not found" });
  res.json(updated);
});
