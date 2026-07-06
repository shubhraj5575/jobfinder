import { and, asc, eq, gt } from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import {
  applications,
  applicationEvents,
  statusHistory,
  type Application,
  type ApplicationEvent,
  type ApplicationStatus,
  type EventKind,
  type EventSource,
  type StatusHistoryRow,
} from "../db/schema.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

function ghostedAfterDays(): number {
  const configured = Number(process.env.GHOSTED_AFTER_DAYS);
  return Number.isFinite(configured) && configured > 0 ? configured : 21;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function latestIso(values: Array<string | null | undefined>): string | null {
  let best: { value: string; ms: number } | null = null;
  for (const value of values) {
    const ms = parseTime(value);
    if (ms === null) continue;
    if (!best || ms > best.ms) best = { value: value!, ms };
  }
  return best?.value ?? null;
}

export async function listEvents(
  db: DbHandle,
  applicationId: number
): Promise<ApplicationEvent[]> {
  return db
    .select()
    .from(applicationEvents)
    .where(eq(applicationEvents.applicationId, applicationId))
    .orderBy(asc(applicationEvents.at), asc(applicationEvents.id))
    .all();
}

export async function listStatusHistory(
  db: DbHandle,
  applicationId: number
): Promise<StatusHistoryRow[]> {
  return db
    .select()
    .from(statusHistory)
    .where(eq(statusHistory.applicationId, applicationId))
    .orderBy(asc(statusHistory.at), asc(statusHistory.id))
    .all();
}

export async function seedStatusHistory(
  db: DbHandle,
  applicationId: number,
  toStatus: ApplicationStatus,
  opts: { source: EventSource; note?: string | null; at?: string }
): Promise<StatusHistoryRow | null> {
  const existing = await db
    .select()
    .from(statusHistory)
    .where(eq(statusHistory.applicationId, applicationId))
    .limit(1)
    .get();
  if (existing) return null;
  return db
    .insert(statusHistory)
    .values({
      applicationId,
      fromStatus: null,
      toStatus,
      source: opts.source,
      note: opts.note ?? null,
      at: opts.at ?? nowIso(),
    })
    .returning()
    .get();
}

export interface CreateEventInput {
  applicationId: number;
  kind: EventKind;
  title: string;
  at: string;
  durationMinutes?: number | null;
  notes?: string | null;
  source: EventSource;
}

export async function createEvent(
  db: DbHandle,
  input: CreateEventInput
): Promise<ApplicationEvent> {
  const now = nowIso();
  const event = await db
    .insert(applicationEvents)
    .values({
      applicationId: input.applicationId,
      kind: input.kind,
      title: input.title,
      at: input.at,
      durationMinutes: input.durationMinutes ?? null,
      notes: input.notes ?? null,
      source: input.source,
      completed: false,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  await syncNextEvent(db, input.applicationId);
  return event;
}

export interface UpdateEventPatch {
  kind?: EventKind;
  title?: string;
  at?: string;
  durationMinutes?: number | null;
  notes?: string | null;
  completed?: boolean;
}

export async function updateEvent(
  db: DbHandle,
  eventId: number,
  patch: UpdateEventPatch
): Promise<ApplicationEvent | null> {
  const current = await db
    .select()
    .from(applicationEvents)
    .where(eq(applicationEvents.id, eventId))
    .get();
  if (!current) return null;

  const values: Partial<typeof applicationEvents.$inferInsert> = { updatedAt: nowIso() };
  if (patch.kind !== undefined) values.kind = patch.kind;
  if (patch.title !== undefined) values.title = patch.title;
  if (patch.at !== undefined) values.at = patch.at;
  if (patch.durationMinutes !== undefined) values.durationMinutes = patch.durationMinutes;
  if (patch.notes !== undefined) values.notes = patch.notes;
  if (patch.completed !== undefined) values.completed = patch.completed;

  const updated = await db
    .update(applicationEvents)
    .set(values)
    .where(eq(applicationEvents.id, eventId))
    .returning()
    .get();
  await syncNextEvent(db, current.applicationId);
  return updated ?? null;
}

export async function deleteEvent(db: DbHandle, eventId: number): Promise<boolean> {
  const removed = await db
    .delete(applicationEvents)
    .where(eq(applicationEvents.id, eventId))
    .returning()
    .get();
  if (!removed) return false;
  await syncNextEvent(db, removed.applicationId);
  return true;
}

export async function setLegacyNextEvent(
  db: DbHandle,
  applicationId: number,
  input: { at?: string | null; title?: string | null }
): Promise<Application | null> {
  const current = await db.select().from(applications).where(eq(applications.id, applicationId)).get();
  if (!current) return null;

  const existing = current.nextEventAt
    ? await db
        .select()
        .from(applicationEvents)
        .where(
          and(
            eq(applicationEvents.applicationId, applicationId),
            eq(applicationEvents.kind, "other"),
            eq(applicationEvents.completed, false),
            eq(applicationEvents.at, current.nextEventAt)
          )
        )
        .orderBy(asc(applicationEvents.id))
        .limit(1)
        .get()
    : null;

  const nextAt = input.at !== undefined ? input.at : current.nextEventAt;
  const nextTitle =
    input.title !== undefined
      ? input.title
      : existing?.title ?? current.nextEventTitle ?? "Next step";

  if (nextAt === null) {
    if (existing) await deleteEvent(db, existing.id);
    return syncNextEvent(db, applicationId);
  }
  if (!nextAt) return syncNextEvent(db, applicationId);

  const title = nextTitle?.trim() || "Next step";
  if (existing) {
    await updateEvent(db, existing.id, { at: nextAt, title });
  } else {
    await createEvent(db, {
      applicationId,
      kind: "other",
      title,
      at: nextAt,
      source: "user",
    });
  }
  return (await db.select().from(applications).where(eq(applications.id, applicationId)).get()) ?? null;
}

export async function syncNextEvent(
  db: DbHandle,
  applicationId: number,
  clock: () => Date = () => new Date()
): Promise<Application | null> {
  const next = await db
    .select()
    .from(applicationEvents)
    .where(
      and(
        eq(applicationEvents.applicationId, applicationId),
        eq(applicationEvents.completed, false),
        gt(applicationEvents.at, clock().toISOString())
      )
    )
    .orderBy(asc(applicationEvents.at), asc(applicationEvents.id))
    .limit(1)
    .get();

  const updated = await db
    .update(applications)
    .set({
      nextEventAt: next?.at ?? null,
      nextEventTitle: next?.title ?? null,
      updatedAt: nowIso(),
    })
    .where(eq(applications.id, applicationId))
    .returning()
    .get();
  return updated ?? null;
}

export interface StatusChangeResult {
  changed: boolean;
  application: Application | null;
  history: StatusHistoryRow | null;
}

export async function recordStatusChange(
  db: DbHandle,
  applicationId: number,
  toStatus: ApplicationStatus,
  opts: { source: EventSource; note?: string | null; at?: string }
): Promise<StatusChangeResult> {
  const current = await db
    .select()
    .from(applications)
    .where(eq(applications.id, applicationId))
    .get();
  if (!current) return { changed: false, application: null, history: null };
  if (current.status === toStatus) {
    return { changed: false, application: current, history: null };
  }

  const at = opts.at ?? nowIso();
  const history = await db
    .insert(statusHistory)
    .values({
      applicationId,
      fromStatus: current.status,
      toStatus,
      source: opts.source,
      note: opts.note ?? null,
      at,
    })
    .returning()
    .get();

  const patch: Partial<typeof applications.$inferInsert> = {
    status: toStatus,
    updatedAt: at,
  };
  if (toStatus === "Applied" && !current.appliedAt) patch.appliedAt = at;

  const application = await db
    .update(applications)
    .set(patch)
    .where(eq(applications.id, applicationId))
    .returning()
    .get();
  return { changed: true, application: application ?? null, history };
}

export interface ActivityApplication {
  id: number;
  updatedAt?: string | null;
  appliedAt?: string | null;
  status: string;
}

export async function getLastActivityAt(
  db: DbHandle,
  applicationId: number,
  app?: ActivityApplication
): Promise<string | null> {
  const current =
    app ?? (await db.select().from(applications).where(eq(applications.id, applicationId)).get());
  if (!current) return null;

  const history = await listStatusHistory(db, applicationId);
  const events = await listEvents(db, applicationId);
  return latestIso([
    current.updatedAt,
    current.appliedAt,
    ...history.map((h) => h.at),
    ...events.map((e) => e.at),
    ...events.map((e) => e.updatedAt),
  ]);
}

export function isGhosted(
  app: ActivityApplication & { lastActivityAt?: string | null },
  now: Date = new Date(),
  afterDays = ghostedAfterDays()
): boolean {
  if (app.status !== "Applied") return false;
  const lastMs = parseTime(app.lastActivityAt ?? app.updatedAt ?? app.appliedAt);
  if (lastMs === null) return false;
  return now.getTime() - lastMs > afterDays * DAY_MS;
}

export async function listGhostedApplications(
  db: DbHandle,
  now: Date = new Date()
): Promise<Array<Application & { lastActivityAt: string | null }>> {
  const applied = await db
    .select()
    .from(applications)
    .where(eq(applications.status, "Applied"))
    .all();
  const out: Array<Application & { lastActivityAt: string | null }> = [];
  for (const app of applied) {
    const lastActivityAt = await getLastActivityAt(db, app.id, app);
    if (isGhosted({ ...app, lastActivityAt }, now)) out.push({ ...app, lastActivityAt });
  }
  return out;
}
