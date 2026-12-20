import { Router } from "express";
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import {
  applications,
  applicationEvents,
  jobs,
  APPLICATION_STATUSES,
  type Application,
  type ApplicationEvent,
  type ApplicationStatus,
  type Job,
} from "../db/schema.ts";
import { getMatchesFor } from "../services/scoring.ts";
import { buildIcs, buildCalendar, type IcsEvent } from "../services/calendar.ts";
import {
  getLastActivityAt,
  isGhosted,
  listStatusHistory,
  recordStatusChange,
  seedStatusHistory,
  setLegacyNextEvent,
} from "../services/applicationEvents.ts";

export const applicationsRouter = Router();

function isStatus(v: unknown): v is ApplicationStatus {
  return typeof v === "string" && (APPLICATION_STATUSES as readonly string[]).includes(v);
}

/** Coerce a client date value: null clears, a parseable string → ISO, else undefined. */
function toIsoOrNull(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v === "string") {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return undefined;
}

function toDateOrNull(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (!trimmed) return null;
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return trimmed.slice(0, 10);
  }
  return undefined;
}

function daysSince(iso: string | null | undefined, now = new Date()): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.floor((now.getTime() - ms) / (24 * 60 * 60 * 1000)));
}

async function latestStatusAt(app: Application): Promise<string> {
  const history = await listStatusHistory(getDb().db, app.id);
  return history.at(-1)?.at ?? app.updatedAt ?? app.createdAt;
}

export function applicationEventRowToIcsEvent(r: {
  application_events: ApplicationEvent;
  applications: Application;
  jobs: Job;
}): IcsEvent {
  return {
    uid: `event-${r.application_events.id}@jobfinder`,
    start: r.application_events.at,
    summary: `${r.application_events.title} — ${r.jobs.company} (${r.jobs.title})`,
    description: [
      `${r.jobs.title} @ ${r.jobs.company}`,
      `Apply/posting: ${r.jobs.url}`,
      r.application_events.notes || "",
      r.applications.notes || "",
    ]
      .filter(Boolean)
      .join("\n"),
    url: r.jobs.url,
    location: r.jobs.remote ? "Remote" : r.jobs.location ?? undefined,
    durationMinutes: r.application_events.durationMinutes ?? undefined,
  };
}

// GET /api/applications — every tracked job with its job details (Kanban data).
// Each job carries its cached AI match (read-time, no LLM) for score chips.
applicationsRouter.get("/applications", async (_req, res) => {
  const { db } = getDb();
  const rows = await db
    .select()
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .orderBy(desc(applications.updatedAt))
    .all();
  const matches = await getMatchesFor(db, rows.map((r) => r.jobs.id));
  res.json(
    await Promise.all(
      rows.map(async (r) => {
        const lastActivityAt = await getLastActivityAt(db, r.applications.id, r.applications);
        const statusAt = await latestStatusAt(r.applications);
        return {
          ...r.applications,
          ghosted: isGhosted({ ...r.applications, lastActivityAt }),
          daysInColumn: daysSince(statusAt),
          lastActivityAt,
          job: { ...r.jobs, match: matches.get(r.jobs.id) ?? null },
        };
      })
    )
  );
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
  await seedStatusHistory(db, row.id, status, { source: "user", at: now });
  res.status(201).json(row);
});

// PATCH /api/applications/:id { status?, notes?, nextEventAt?, nextEventTitle? }
// — move column / edit notes / schedule the next step (calendar).
applicationsRouter.patch("/applications/:id", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const current = await db.select().from(applications).where(eq(applications.id, id)).get();
  if (!current) return res.status(404).json({ error: "Application not found" });

  const now = new Date().toISOString();
  const patch: Partial<typeof applications.$inferInsert> = {};

  if (req.body?.rejectionFeedback !== undefined) {
    const feedback = req.body.rejectionFeedback;
    if (feedback !== null && (typeof feedback !== "string" || feedback.length > 4000)) {
      return res.status(400).json({ error: "Rejection feedback must be 4,000 characters or fewer" });
    }
    patch.rejectionFeedback = feedback?.trim() || null;
  }

  if (req.body?.status !== undefined) {
    if (!isStatus(req.body.status)) return res.status(400).json({ error: "Invalid status" });
    await recordStatusChange(db, id, req.body.status, { source: "user", at: now });
  }
  if (req.body?.notes !== undefined) {
    patch.notes = typeof req.body.notes === "string" ? req.body.notes : null;
  }
  if (req.body?.offerSalary !== undefined) {
    patch.offerSalary =
      typeof req.body.offerSalary === "string" && req.body.offerSalary.trim()
        ? req.body.offerSalary.trim()
        : null;
  }
  if (req.body?.offerJoiningDate !== undefined) {
    const date = toDateOrNull(req.body.offerJoiningDate);
    if (date === undefined) return res.status(400).json({ error: "Invalid offerJoiningDate" });
    patch.offerJoiningDate = date;
  }
  let nextEventAt: string | null | undefined;
  if (req.body?.nextEventAt !== undefined) {
    const iso = toIsoOrNull(req.body.nextEventAt);
    if (iso === undefined) return res.status(400).json({ error: "Invalid nextEventAt date" });
    nextEventAt = iso;
  }
  let nextEventTitle: string | null | undefined;
  if (req.body?.nextEventTitle !== undefined) {
    nextEventTitle =
      typeof req.body.nextEventTitle === "string" && req.body.nextEventTitle.trim()
        ? req.body.nextEventTitle.trim()
        : null;
  }

  if (Object.keys(patch).length) {
    await db
      .update(applications)
      .set({ ...patch, updatedAt: now })
      .where(eq(applications.id, id))
      .run();
  }
  if (nextEventAt !== undefined || nextEventTitle !== undefined) {
    await setLegacyNextEvent(db, id, { at: nextEventAt, title: nextEventTitle });
  }

  const row = await db.select().from(applications).where(eq(applications.id, id)).get();
  res.json(row);
});

// GET /api/calendar.ics — EVERY scheduled next step as one subscribable feed.
// Add it to Google/Apple/Outlook via "subscribe from URL" once and auto-queued
// Apply reminders + interviews appear on your calendar with no further steps.
// Stable UIDs mean re-syncs update events in place.
applicationsRouter.get("/calendar.ics", async (_req, res) => {
  const { db } = getDb();
  const rows = await db
    .select()
    .from(applicationEvents)
    .innerJoin(applications, eq(applicationEvents.applicationId, applications.id))
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(eq(applicationEvents.completed, false))
    .orderBy(asc(applicationEvents.at), asc(applicationEvents.id))
    .all();

  const events: IcsEvent[] = rows.map(applicationEventRowToIcsEvent);

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", 'inline; filename="jobfinder.ics"');
  res.send(buildCalendar(events, { name: "JobFinder" }));
});

// GET /api/applications/:id/calendar.ics — the scheduled next step as a
// downloadable RFC-5545 event (works in Apple/Google/Outlook, no OAuth).
applicationsRouter.get("/applications/:id/calendar.ics", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const row = await db
    .select()
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(eq(applications.id, id))
    .get();
  if (!row) return res.status(404).json({ error: "Application not found" });
  const app = row.applications;
  const job = row.jobs;
  if (!app.nextEventAt) {
    return res.status(404).json({ error: "No next event scheduled for this application" });
  }
  const event = await db
    .select()
    .from(applicationEvents)
    .where(
      and(
        eq(applicationEvents.applicationId, app.id),
        eq(applicationEvents.completed, false),
        eq(applicationEvents.at, app.nextEventAt)
      )
    )
    .orderBy(asc(applicationEvents.id))
    .limit(1)
    .get();

  const ics = buildIcs({
    uid: event ? `event-${event.id}@jobfinder` : `application-${app.id}@jobfinder`,
    start: app.nextEventAt,
    summary: `${app.nextEventTitle || "Next step"} — ${job.company} (${job.title})`,
    description: [
      `${job.title} @ ${job.company}`,
      `Apply/posting: ${job.url}`,
      event?.notes || "",
      app.notes || "",
    ]
      .filter(Boolean)
      .join("\n"),
    url: job.url,
    location: job.remote ? "Remote" : job.location ?? undefined,
    durationMinutes: event?.durationMinutes ?? undefined,
  });

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="jobfinder-${app.id}.ics"`);
  res.send(ics);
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
    byStatus.Applied + byStatus["In Process"] + byStatus.Interviewing + byStatus.Offer + byStatus.Rejected;
  const responses = byStatus["In Process"] + byStatus.Interviewing + byStatus.Offer + byStatus.Rejected;
  const responseRate = appliedOut > 0 ? responses / appliedOut : 0;

  res.json({ byStatus, total, overTime, appliedOut, responses, responseRate });
});
