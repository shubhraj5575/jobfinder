import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, type DbBundle } from "../db/index.ts";
import { applications, applicationEvents, jobs } from "../db/schema.ts";
import {
  createEvent,
  deleteEvent,
  getLastActivityAt,
  isGhosted,
  listEvents,
  listGhostedApplications,
  recordStatusChange,
  setLegacyNextEvent,
  syncNextEvent,
  updateEvent,
} from "./applicationEvents.ts";

const NOW = "2026-07-01T00:00:00.000Z";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

async function seedJob(): Promise<number> {
  const row = await bundle.db
    .insert(jobs)
    .values({
      source: "test",
      sourceId: String(Math.random()),
      title: "Business Analyst",
      company: "Acme",
      location: "Remote",
      remote: true,
      tags: [],
      url: `https://example.com/${Math.random()}`,
      description: "Analyze things",
      postedAt: NOW,
      fetchedAt: NOW,
      dedupKey: `dedup-${Math.random()}`,
      mergeKey: `acme|business analyst-${Math.random()}`,
      eligibility: "pass",
    })
    .returning()
    .get();
  return row.id;
}

async function seedApplication(over: Partial<typeof applications.$inferInsert> = {}): Promise<number> {
  const jobId = await seedJob();
  const row = await bundle.db
    .insert(applications)
    .values({
      jobId,
      status: "Saved",
      notes: null,
      appliedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      ...over,
    })
    .returning()
    .get();
  return row.id;
}

async function rawEvent(
  applicationId: number,
  over: Partial<typeof applicationEvents.$inferInsert>
) {
  await bundle.db
    .insert(applicationEvents)
    .values({
      applicationId,
      kind: "other",
      title: "Event",
      at: "2026-07-10T00:00:00.000Z",
      source: "user",
      completed: false,
      createdAt: NOW,
      updatedAt: NOW,
      ...over,
    })
    .run();
}

describe("application event mirror", () => {
  it("syncs the mirror to the soonest future incomplete event", async () => {
    const applicationId = await seedApplication({
      nextEventAt: "2026-12-01T00:00:00.000Z",
      nextEventTitle: "Stale",
    });
    await rawEvent(applicationId, { title: "Past", at: "2026-06-30T00:00:00.000Z" });
    await rawEvent(applicationId, {
      title: "Completed",
      at: "2026-07-02T00:00:00.000Z",
      completed: true,
    });
    await rawEvent(applicationId, { title: "Second", at: "2026-07-05T00:00:00.000Z" });
    await rawEvent(applicationId, { title: "First", at: "2026-07-03T00:00:00.000Z" });

    const app = await syncNextEvent(bundle.db, applicationId, () => new Date(NOW));

    expect(app?.nextEventAt).toBe("2026-07-03T00:00:00.000Z");
    expect(app?.nextEventTitle).toBe("First");
  });

  it("proxies legacy next-step patches through an other/user event", async () => {
    const applicationId = await seedApplication();

    let app = await setLegacyNextEvent(bundle.db, applicationId, {
      at: "2099-02-01T09:00:00.000Z",
      title: "Check portal",
    });
    expect(app?.nextEventAt).toBe("2099-02-01T09:00:00.000Z");
    expect(app?.nextEventTitle).toBe("Check portal");
    let events = await listEvents(bundle.db, applicationId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "other", source: "user", title: "Check portal" });

    app = await setLegacyNextEvent(bundle.db, applicationId, {
      at: "2099-02-02T09:00:00.000Z",
      title: "Follow up",
    });
    expect(app?.nextEventAt).toBe("2099-02-02T09:00:00.000Z");
    events = await listEvents(bundle.db, applicationId);
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe("Follow up");

    app = await setLegacyNextEvent(bundle.db, applicationId, { at: null });
    expect(app?.nextEventAt).toBeNull();
    expect(await listEvents(bundle.db, applicationId)).toHaveLength(0);
  });

  it("clears the mirror when only past events remain", async () => {
    const applicationId = await seedApplication({
      nextEventAt: "2026-07-05T00:00:00.000Z",
      nextEventTitle: "Stale",
    });
    await rawEvent(applicationId, { title: "Past", at: "2026-06-30T00:00:00.000Z" });

    const app = await syncNextEvent(bundle.db, applicationId, () => new Date(NOW));

    expect(app?.nextEventAt).toBeNull();
    expect(app?.nextEventTitle).toBeNull();
  });

  it("round-trips CRUD operations and keeps the mirror synced", async () => {
    const applicationId = await seedApplication();
    const event = await createEvent(bundle.db, {
      applicationId,
      kind: "follow_up",
      title: "Follow up",
      at: "2099-01-01T10:00:00.000Z",
      durationMinutes: 30,
      notes: "Send a note",
      source: "user",
    });
    expect(await listEvents(bundle.db, applicationId)).toHaveLength(1);
    let app = await bundle.db.select().from(applications).where(eq(applications.id, applicationId)).get();
    expect(app?.nextEventTitle).toBe("Follow up");

    const updated = await updateEvent(bundle.db, event.id, {
      title: "Done",
      completed: true,
    });
    expect(updated?.title).toBe("Done");
    app = await bundle.db.select().from(applications).where(eq(applications.id, applicationId)).get();
    expect(app?.nextEventAt).toBeNull();

    expect(await deleteEvent(bundle.db, event.id)).toBe(true);
    expect(await listEvents(bundle.db, applicationId)).toHaveLength(0);
  });
});

describe("recordStatusChange", () => {
  it("writes status history, updates status, and stamps appliedAt once", async () => {
    const applicationId = await seedApplication({ status: "Saved" });
    const first = await recordStatusChange(bundle.db, applicationId, "Applied", {
      source: "user",
      note: "Submitted manually",
      at: "2026-07-02T12:00:00.000Z",
    });

    expect(first.changed).toBe(true);
    expect(first.application?.status).toBe("Applied");
    expect(first.application?.appliedAt).toBe("2026-07-02T12:00:00.000Z");
    expect(first.history?.fromStatus).toBe("Saved");
    expect(first.history?.toStatus).toBe("Applied");
    expect(first.history?.source).toBe("user");

    const second = await recordStatusChange(bundle.db, applicationId, "Applied", {
      source: "user",
      at: "2026-07-03T12:00:00.000Z",
    });
    expect(second.changed).toBe(false);

    const rows = await bundle.client.execute({
      sql: "SELECT * FROM status_history WHERE application_id = ?",
      args: [applicationId],
    });
    expect(rows.rows).toHaveLength(1);
  });
});

describe("ghosted applications", () => {
  it("uses the injected clock and default 21-day threshold", () => {
    expect(
      isGhosted(
        { id: 1, status: "Applied", updatedAt: "2026-06-11T00:00:00.000Z" },
        new Date("2026-07-01T00:00:00.000Z")
      )
    ).toBe(false);
    expect(
      isGhosted(
        { id: 1, status: "Applied", updatedAt: "2026-06-09T00:00:00.000Z" },
        new Date("2026-07-01T00:00:00.000Z")
      )
    ).toBe(true);
    expect(
      isGhosted(
        { id: 1, status: "Interviewing", updatedAt: "2026-06-01T00:00:00.000Z" },
        new Date("2026-07-01T00:00:00.000Z")
      )
    ).toBe(false);
  });

  it("treats event/history activity as a reset", async () => {
    const old = await seedApplication({
      status: "Applied",
      appliedAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    const active = await seedApplication({
      status: "Applied",
      appliedAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    await rawEvent(active, {
      kind: "follow_up",
      at: "2026-06-25T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    });

    expect(await getLastActivityAt(bundle.db, active)).toBe("2026-06-25T00:00:00.000Z");
    const ghosted = await listGhostedApplications(
      bundle.db,
      new Date("2026-07-01T00:00:00.000Z")
    );

    expect(ghosted.map((a) => a.id)).toEqual([old]);
  });
});
