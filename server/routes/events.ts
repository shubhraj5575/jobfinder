import { Router } from "express";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { applications, EVENT_KINDS, type EventKind } from "../db/schema.ts";
import {
  createEvent,
  deleteEvent,
  listEvents,
  listStatusHistory,
  updateEvent,
  type UpdateEventPatch,
} from "../services/applicationEvents.ts";

export const eventsRouter = Router();

function isKind(v: unknown): v is EventKind {
  return typeof v === "string" && (EVENT_KINDS as readonly string[]).includes(v);
}

function toIso(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function parseDuration(v: unknown): number | null | undefined {
  if (v === null) return null;
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return undefined;
  return Math.round(v);
}

async function applicationExists(id: number): Promise<boolean> {
  const { db } = getDb();
  const row = await db
    .select({ id: applications.id })
    .from(applications)
    .where(eq(applications.id, id))
    .get();
  return Boolean(row);
}

eventsRouter.get("/applications/:id/events", async (req, res) => {
  const { db } = getDb();
  const applicationId = Number(req.params.id);
  if (!Number.isFinite(applicationId)) {
    return res.status(400).json({ error: "Invalid application id" });
  }
  if (!(await applicationExists(applicationId))) {
    return res.status(404).json({ error: "Application not found" });
  }
  res.json(await listEvents(db, applicationId));
});

eventsRouter.post("/applications/:id/events", async (req, res) => {
  const { db } = getDb();
  const applicationId = Number(req.params.id);
  if (!Number.isFinite(applicationId)) {
    return res.status(400).json({ error: "Invalid application id" });
  }
  if (!(await applicationExists(applicationId))) {
    return res.status(404).json({ error: "Application not found" });
  }
  if (!isKind(req.body?.kind)) return res.status(400).json({ error: "Invalid event kind" });
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  if (!title) return res.status(400).json({ error: "title required" });
  const at = toIso(req.body?.at);
  if (!at) return res.status(400).json({ error: "Invalid event date" });
  const durationMinutes = parseDuration(req.body?.durationMinutes);
  if (durationMinutes === undefined && req.body?.durationMinutes !== undefined) {
    return res.status(400).json({ error: "Invalid durationMinutes" });
  }
  let notes: string | null | undefined;
  if (req.body?.notes !== undefined) {
    if (typeof req.body.notes !== "string" && req.body.notes !== null) {
      return res.status(400).json({ error: "Invalid notes" });
    }
    notes = req.body.notes;
  }

  const event = await createEvent(db, {
    applicationId,
    kind: req.body.kind,
    title,
    at,
    durationMinutes,
    notes,
    source: "user",
  });
  res.status(201).json(event);
});

eventsRouter.patch("/events/:id", async (req, res) => {
  const { db } = getDb();
  const eventId = Number(req.params.id);
  if (!Number.isFinite(eventId)) return res.status(400).json({ error: "Invalid event id" });

  const patch: UpdateEventPatch = {};
  if (req.body?.kind !== undefined) {
    if (!isKind(req.body.kind)) return res.status(400).json({ error: "Invalid event kind" });
    patch.kind = req.body.kind;
  }
  if (req.body?.title !== undefined) {
    const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
    if (!title) return res.status(400).json({ error: "Invalid title" });
    patch.title = title;
  }
  if (req.body?.at !== undefined) {
    const at = toIso(req.body.at);
    if (!at) return res.status(400).json({ error: "Invalid event date" });
    patch.at = at;
  }
  if (req.body?.durationMinutes !== undefined) {
    const durationMinutes = parseDuration(req.body.durationMinutes);
    if (durationMinutes === undefined) {
      return res.status(400).json({ error: "Invalid durationMinutes" });
    }
    patch.durationMinutes = durationMinutes;
  }
  if (req.body?.notes !== undefined) {
    if (typeof req.body.notes !== "string" && req.body.notes !== null) {
      return res.status(400).json({ error: "Invalid notes" });
    }
    patch.notes = req.body.notes;
  }
  if (req.body?.completed !== undefined) {
    if (typeof req.body.completed !== "boolean") {
      return res.status(400).json({ error: "Invalid completed" });
    }
    patch.completed = req.body.completed;
  }

  const event = await updateEvent(db, eventId, patch);
  if (!event) return res.status(404).json({ error: "Event not found" });
  res.json(event);
});

eventsRouter.delete("/events/:id", async (req, res) => {
  const { db } = getDb();
  const eventId = Number(req.params.id);
  if (!Number.isFinite(eventId)) return res.status(400).json({ error: "Invalid event id" });
  const ok = await deleteEvent(db, eventId);
  if (!ok) return res.status(404).json({ error: "Event not found" });
  res.json({ ok: true });
});

eventsRouter.get("/applications/:id/history", async (req, res) => {
  const { db } = getDb();
  const applicationId = Number(req.params.id);
  if (!Number.isFinite(applicationId)) {
    return res.status(400).json({ error: "Invalid application id" });
  }
  if (!(await applicationExists(applicationId))) {
    return res.status(404).json({ error: "Application not found" });
  }
  res.json(await listStatusHistory(db, applicationId));
});
