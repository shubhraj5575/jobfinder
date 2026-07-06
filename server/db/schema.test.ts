import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createDb } from "./index.ts";
import { applicationEvents, applications, applyAttempts, emails, jobs, statusHistory } from "./schema.ts";

async function columns(client: any, table: string): Promise<string[]> {
  return (await client.execute(`PRAGMA table_info(${table})`)).rows.map(
    (c: any) => c.name
  );
}

async function indexes(
  client: any,
  table: string
): Promise<{ name: string; unique: number }[]> {
  return (await client.execute(`PRAGMA index_list(${table})`)).rows as any;
}

describe("v2/v3 schema: job_matches + answer_bank", () => {
  it("creates the job_matches table with the score-cache columns", async () => {
    const { client } = await createDb(":memory:");
    const cols = await columns(client, "job_matches");
    for (const c of [
      "id", "job_id", "match_score", "archetype", "rationale",
      "dimensions", "job_hash", "profile_hash", "provider", "created_at",
    ]) {
      expect(cols).toContain(c);
    }
  });

  it("enforces one match row per job (unique index on job_id)", async () => {
    const { client } = await createDb(":memory:");
    const idx = await indexes(client, "job_matches");
    expect(idx.some((i) => i.unique === 1)).toBe(true);
  });

  it("creates the answer_bank table with a unique key", async () => {
    const { client } = await createDb(":memory:");
    const cols = await columns(client, "answer_bank");
    for (const c of ["id", "key", "label", "value", "updated_at"]) {
      expect(cols).toContain(c);
    }
    const idx = await indexes(client, "answer_bank");
    expect(idx.some((i) => i.unique === 1)).toBe(true);
  });

  it("enforces unique job_id: a second match row for one job fails", async () => {
    const { client } = await createDb(":memory:");
    await client.execute(
      "INSERT INTO jobs (source, source_id, title, company, url, fetched_at, dedup_key) VALUES ('x','1','T','C','https://x/1','t','k')"
    );
    await client.execute(
      "INSERT INTO job_matches (job_id, match_score, job_hash, profile_hash, provider, created_at) VALUES (1, 50, 'h', 'p', 'mock', 't')"
    );
    await expect(
      client.execute(
        "INSERT INTO job_matches (job_id, match_score, job_hash, profile_hash, provider, created_at) VALUES (1, 60, 'h2', 'p2', 'mock', 't')"
      )
    ).rejects.toThrow();
  });
});

describe("calendar columns on applications", () => {
  it("fresh schema includes next_event_at and next_event_title", async () => {
    const { client } = await createDb(":memory:");
    const cols = await columns(client, "applications");
    expect(cols).toContain("next_event_at");
    expect(cols).toContain("next_event_title");
  });

  it("accepts an application row with a scheduled next event", async () => {
    const { client } = await createDb(":memory:");
    await client.execute(
      "INSERT INTO jobs (source, source_id, title, company, url, fetched_at, dedup_key) VALUES ('x','1','T','C','https://x/1','t','k')"
    );
    await client.execute(
      "INSERT INTO applications (job_id, created_at, updated_at, next_event_at, next_event_title) VALUES (1, 't', 't', '2026-07-04T10:00:00.000Z', 'Follow up')"
    );
    const row = (
      await client.execute("SELECT next_event_at, next_event_title FROM applications")
    ).rows[0] as any;
    expect(row.next_event_at).toBe("2026-07-04T10:00:00.000Z");
    expect(row.next_event_title).toBe("Follow up");
  });
});

describe("P2.1: application_events + status_history + deadline/offer columns", () => {
  it("fresh schema includes deadline/deadline_source on jobs and offer_salary/offer_joining_date on applications", async () => {
    const { client } = await createDb(":memory:");
    const jobCols = await columns(client, "jobs");
    expect(jobCols).toContain("deadline");
    expect(jobCols).toContain("deadline_source");
    const appCols = await columns(client, "applications");
    expect(appCols).toContain("offer_salary");
    expect(appCols).toContain("offer_joining_date");
  });

  it("creates application_events and status_history with an index on application_id", async () => {
    const { client } = await createDb(":memory:");
    const eventCols = await columns(client, "application_events");
    for (const c of [
      "id", "application_id", "kind", "title", "at", "duration_minutes",
      "notes", "source", "completed", "created_at", "updated_at",
    ]) {
      expect(eventCols).toContain(c);
    }
    const historyCols = await columns(client, "status_history");
    for (const c of ["id", "application_id", "from_status", "to_status", "source", "note", "at"]) {
      expect(historyCols).toContain(c);
    }
    const eventIdx = await indexes(client, "application_events");
    expect(eventIdx.some((i) => i.name === "application_events_application_id_idx")).toBe(true);
    expect(eventIdx.some((i) => i.name === "application_events_at_idx")).toBe(true);
    const historyIdx = await indexes(client, "status_history");
    expect(historyIdx.some((i) => i.name === "status_history_application_id_idx")).toBe(true);
  });

  it("rejects an application_events insert whose application_id has no parent application row (FK)", async () => {
    const { client } = await createDb(":memory:");
    await expect(
      client.execute(
        "INSERT INTO application_events (application_id, kind, title, at, source, created_at, updated_at) VALUES (999, 'other', 'Ghost', 't', 'backfill', 't', 't')"
      )
    ).rejects.toThrow();
  });

  it("rejects a status_history insert whose application_id has no parent application row (FK)", async () => {
    const { client } = await createDb(":memory:");
    await expect(
      client.execute(
        "INSERT INTO status_history (application_id, to_status, source, at) VALUES (999, 'Saved', 'backfill', 't')"
      )
    ).rejects.toThrow();
  });

  it("round-trips the completed boolean through drizzle's boolean mode", async () => {
    const { db } = await createDb(":memory:");
    await db
      .insert(jobs)
      .values({
        source: "x",
        sourceId: "1",
        title: "T",
        company: "C",
        url: "https://x/1",
        fetchedAt: "t",
        dedupKey: "k",
      })
      .run();
    const job = await db.select().from(jobs).get();
    const app = await db
      .insert(applications)
      .values({ jobId: job!.id, createdAt: "t", updatedAt: "t" })
      .returning()
      .get();

    const inserted = await db
      .insert(applicationEvents)
      .values({
        applicationId: app.id,
        kind: "interview",
        title: "Onsite",
        at: "2026-08-01T00:00:00.000Z",
        source: "user",
        completed: true,
        createdAt: "t",
        updatedAt: "t",
      })
      .returning()
      .get();
    expect(inserted.completed).toBe(true);

    const fetched = await db
      .select()
      .from(applicationEvents)
      .where(eq(applicationEvents.id, inserted.id))
      .get();
    expect(fetched!.completed).toBe(true);
  });

  it("defaults completed to false when not supplied", async () => {
    const { db } = await createDb(":memory:");
    const job = await db
      .insert(jobs)
      .values({
        source: "x",
        sourceId: "2",
        title: "T2",
        company: "C2",
        url: "https://x/2",
        fetchedAt: "t",
        dedupKey: "k2",
      })
      .returning()
      .get();
    const app = await db
      .insert(applications)
      .values({ jobId: job.id, createdAt: "t", updatedAt: "t" })
      .returning()
      .get();
    const event = await db
      .insert(applicationEvents)
      .values({
        applicationId: app.id,
        kind: "other",
        title: "Next step",
        at: "2026-08-01T00:00:00.000Z",
        source: "backfill",
        createdAt: "t",
        updatedAt: "t",
      })
      .returning()
      .get();
    expect(event.completed).toBe(false);
  });

  it("accepts a status_history seed row with NULL from_status", async () => {
    const { db } = await createDb(":memory:");
    const job = await db
      .insert(jobs)
      .values({
        source: "x",
        sourceId: "3",
        title: "T3",
        company: "C3",
        url: "https://x/3",
        fetchedAt: "t",
        dedupKey: "k3",
      })
      .returning()
      .get();
    const app = await db
      .insert(applications)
      .values({ jobId: job.id, createdAt: "t", updatedAt: "t" })
      .returning()
      .get();
    const row = await db
      .insert(statusHistory)
      .values({
        applicationId: app.id,
        toStatus: "Saved",
        source: "backfill",
        at: "t",
      })
      .returning()
      .get();
    expect(row.fromStatus).toBeNull();
    expect(row.toStatus).toBe("Saved");
  });
});

describe("P3: emails + email_sync_state", () => {
  it("creates email ingestion tables and indexes", async () => {
    const { client } = await createDb(":memory:");
    const emailCols = await columns(client, "emails");
    for (const c of [
      "id", "message_id", "uid", "mailbox", "from_address", "subject", "body_text",
      "received_at", "classification", "confidence", "matched_application_id",
      "needs_review", "created_at",
    ]) {
      expect(emailCols).toContain(c);
    }
    const syncCols = await columns(client, "email_sync_state");
    for (const c of ["mailbox", "uid_validity", "last_uid", "last_polled_at"]) {
      expect(syncCols).toContain(c);
    }
    const emailIdx = await indexes(client, "emails");
    expect(emailIdx.some((i) => i.name === "emails_message_id_idx" && i.unique === 1)).toBe(true);
    expect(emailIdx.some((i) => i.name === "emails_matched_application_id_idx")).toBe(true);
    expect(emailIdx.some((i) => i.name === "emails_needs_review_idx")).toBe(true);
  });

  it("dedupes by message_id and round-trips needs_review boolean", async () => {
    const { db } = await createDb(":memory:");
    const row = await db
      .insert(emails)
      .values({
        messageId: "<m1@example.com>",
        uid: 1,
        mailbox: "INBOX",
        fromAddress: "jobs@example.com",
        subject: "Update",
        bodyText: "Thanks",
        receivedAt: "2026-07-01T00:00:00.000Z",
        classification: "other",
        confidence: 0.4,
        needsReview: true,
        createdAt: "2026-07-01T00:00:00.000Z",
      })
      .returning()
      .get();
    expect(row.needsReview).toBe(true);
    await expect(
      db
        .insert(emails)
        .values({
          messageId: "<m1@example.com>",
          uid: 2,
          mailbox: "INBOX",
          fromAddress: "jobs@example.com",
          subject: "Duplicate",
          bodyText: "Again",
          receivedAt: "2026-07-01T00:00:00.000Z",
          classification: "other",
          confidence: 0.4,
          createdAt: "2026-07-01T00:00:00.000Z",
        })
        .run()
    ).rejects.toThrow();
  });
});

describe("P4: apply_attempts", () => {
  it("creates apply_attempts with status/application indexes", async () => {
    const { client } = await createDb(":memory:");
    const cols = await columns(client, "apply_attempts");
    for (const c of [
      "id", "application_id", "ats_type", "apply_url", "status", "form_snapshot",
      "answers_used", "screenshot_path", "error", "created_at", "updated_at", "submitted_at",
    ]) {
      expect(cols).toContain(c);
    }
    const idx = await indexes(client, "apply_attempts");
    expect(idx.some((i) => i.name === "apply_attempts_application_id_idx")).toBe(true);
    expect(idx.some((i) => i.name === "apply_attempts_status_idx")).toBe(true);
  });

  it("round-trips JSON snapshots through drizzle", async () => {
    const { db } = await createDb(":memory:");
    const job = await db
      .insert(jobs)
      .values({
        source: "x",
        sourceId: "apply",
        title: "T",
        company: "C",
        url: "https://x/apply",
        fetchedAt: "t",
        dedupKey: "apply",
      })
      .returning()
      .get();
    const app = await db
      .insert(applications)
      .values({ jobId: job.id, createdAt: "t", updatedAt: "t" })
      .returning()
      .get();
    const attempt = await db
      .insert(applyAttempts)
      .values({
        applicationId: app.id,
        atsType: "greenhouse",
        applyUrl: "https://boards.greenhouse.io/acme/jobs/1",
        status: "queued",
        formSnapshot: { fields: [{ selector: "#name" }] },
        answersUsed: { values: 1 },
        createdAt: "t",
        updatedAt: "t",
      })
      .returning()
      .get();
    expect(attempt.formSnapshot).toEqual({ fields: [{ selector: "#name" }] });
    expect(attempt.answersUsed).toEqual({ values: 1 });
  });
});
