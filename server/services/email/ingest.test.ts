import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, type DbBundle } from "../../db/index.ts";
import {
  applications,
  applicationEvents,
  emails,
  emailSyncState,
  jobs,
} from "../../db/schema.ts";
import { ingestEmail } from "./ingest.ts";
import type { EmailMessage, EmailPollResult, EmailPollState, EmailTransport } from "./transport.ts";

const NOW = "2026-07-01T00:00:00.000Z";

class FakeTransport implements EmailTransport {
  listCalls = 0;
  windowCalls = 0;
  constructor(
    private readonly next: EmailPollResult,
    private readonly window: EmailPollResult = next
  ) {}
  async listNewMessages(_state: EmailPollState): Promise<EmailPollResult> {
    this.listCalls++;
    return this.next;
  }
  async fetchWindow(_days: number, _mailbox?: string): Promise<EmailPollResult> {
    this.windowCalls++;
    return this.window;
  }
}

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

async function seedApplication(
  company = "Acme",
  status: "Saved" | "Applied" | "Interviewing" | "Offer" | "Rejected" = "Saved"
) {
  const job = await bundle.db
    .insert(jobs)
    .values({
      source: "test",
      sourceId: `${company}-${Math.random()}`,
      title: "Business Analyst",
      company,
      location: "Remote",
      remote: true,
      url: `https://example.com/${company}/${Math.random()}`,
      fetchedAt: NOW,
      dedupKey: `${company}-${Math.random()}`,
      mergeKey: `${company}|business analyst`,
      eligibility: "pass",
    })
    .returning()
    .get();
  return bundle.db
    .insert(applications)
    .values({
      jobId: job.id,
      status,
      createdAt: NOW,
      updatedAt: NOW,
      appliedAt: status === "Applied" ? NOW : null,
    })
    .returning()
    .get();
}

function message(over: Partial<EmailMessage> = {}): EmailMessage {
  return {
    uid: 1,
    mailbox: "INBOX",
    messageId: `<${Math.random()}@example.com>`,
    fromAddress: "no-reply@greenhouse.io",
    subject: "Application update from Acme",
    bodyText: "Thank you for applying to Acme. We received your application.",
    receivedAt: "2026-07-02T00:00:00.000Z",
    ...over,
  };
}

function poll(messages: EmailMessage[], over: Partial<EmailPollResult> = {}): EmailPollResult {
  return {
    mailbox: "INBOX",
    uidValidity: 1,
    lastUid: messages.at(-1)?.uid ?? null,
    messages,
    ...over,
  };
}

describe("ingestEmail", () => {
  it("auto-moves Saved to Applied for a confident application confirmation", async () => {
    const app = await seedApplication("Acme", "Saved");
    const transport = new FakeTransport(poll([message()]));

    const result = await ingestEmail(bundle, transport, {
      autoMove: true,
      now: () => NOW,
    });

    expect(result.moved).toBe(1);
    const updated = await bundle.db.select().from(applications).where(eq(applications.id, app.id)).get();
    expect(updated?.status).toBe("Applied");
    expect(updated?.appliedAt).toBe("2026-07-02T00:00:00.000Z");
  });

  it("creates an interview event and moves forward to Interviewing", async () => {
    const app = await seedApplication("Acme", "Applied");
    const transport = new FakeTransport(
      poll([
        message({
          subject: "Interview with Acme",
          bodyText: "Please schedule your interview with Acme on July 20, 2026 at 3pm.",
        }),
      ])
    );

    const result = await ingestEmail(bundle, transport, { autoMove: true, now: () => NOW });

    expect(result.moved).toBe(1);
    expect(result.eventsCreated).toBe(1);
    const updated = await bundle.db.select().from(applications).where(eq(applications.id, app.id)).get();
    expect(updated?.status).toBe("Interviewing");
    const events = await bundle.db
      .select()
      .from(applicationEvents)
      .where(eq(applicationEvents.applicationId, app.id))
      .all();
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("interview");
    expect(events[0].source).toBe("email");
  });

  it("does not demote Offer to Rejected and sends it to review", async () => {
    const app = await seedApplication("Acme", "Offer");
    const transport = new FakeTransport(
      poll([
        message({
          subject: "Application update from Acme",
          bodyText: "Unfortunately, Acme will not be moving forward with your application.",
        }),
      ])
    );

    const result = await ingestEmail(bundle, transport, { autoMove: true, now: () => NOW });

    expect(result.moved).toBe(0);
    expect(result.needsReview).toBe(1);
    const updated = await bundle.db.select().from(applications).where(eq(applications.id, app.id)).get();
    expect(updated?.status).toBe("Offer");
  });

  it("dedupes re-polled messages by message_id", async () => {
    await seedApplication("Acme", "Saved");
    const msg = message({ messageId: "<same@example.com>" });
    const first = new FakeTransport(poll([msg]));
    await ingestEmail(bundle, first, { autoMove: true, now: () => NOW });

    const second = new FakeTransport(poll([msg]));
    const result = await ingestEmail(bundle, second, { autoMove: true, now: () => NOW });

    expect(result.duplicates).toBe(1);
    expect(result.inserted).toBe(0);
    expect(await bundle.db.select().from(emails).all()).toHaveLength(1);
  });

  it("falls back to a backfill window on UIDVALIDITY mismatch", async () => {
    await seedApplication("Acme", "Saved");
    await bundle.db
      .insert(emailSyncState)
      .values({ mailbox: "INBOX", uidValidity: 1, lastUid: 10, lastPolledAt: NOW })
      .run();
    const transport = new FakeTransport(
      poll([], { uidValidity: 2, lastUid: 10 }),
      poll([message({ uid: 12 })], { uidValidity: 2, lastUid: 12 })
    );

    const result = await ingestEmail(bundle, transport, { autoMove: true, now: () => NOW });

    expect(transport.windowCalls).toBe(1);
    expect(result.inserted).toBe(1);
    const state = await bundle.db.select().from(emailSyncState).where(eq(emailSyncState.mailbox, "INBOX")).get();
    expect(state?.uidValidity).toBe(2);
    expect(state?.lastUid).toBe(12);
  });

  it("syncs a rejection and skips unrelated mail in Gmail job-only mode", async () => {
    const app = await seedApplication("Acme", "Applied");
    const transport = new FakeTransport(poll([
      message({
        subject: "Update on your application",
        bodyText: "Thanks for your interest in the Business Analyst role at Acme. We're moving forward with candidates whose experience is closer to what this role needs.",
      }),
      message({ uid: 2, subject: "Payment update", bodyText: "Your payment was unsuccessful." }),
    ]));

    const result = await ingestEmail(bundle, transport, { provider: null, jobMailOnly: true, autoMove: true });

    expect(result).toMatchObject({ fetched: 2, inserted: 1, moved: 1, lastUid: 2 });
    const updated = await bundle.db.select().from(applications).where(eq(applications.id, app.id)).get();
    expect(updated?.status).toBe("Rejected");
  });

  it("keeps low-confidence messages in the review queue without moving", async () => {
    const app = await seedApplication("Acme", "Saved");
    const transport = new FakeTransport(
      poll([
        message({
          subject: "Acme newsletter",
          bodyText: "Acme has new product updates this month.",
        }),
      ])
    );

    const result = await ingestEmail(bundle, transport, { autoMove: true, now: () => NOW });

    expect(result.moved).toBe(0);
    expect(result.needsReview).toBe(1);
    const row = (await bundle.db.select().from(emails).all())[0];
    expect(row.needsReview).toBe(true);
    const updated = await bundle.db.select().from(applications).where(eq(applications.id, app.id)).get();
    expect(updated?.status).toBe("Saved");
  });
});
