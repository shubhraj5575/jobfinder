import * as chrono from "chrono-node";
import { eq } from "drizzle-orm";
import type { DbBundle, DbHandle } from "../../db/index.ts";
import {
  applications,
  emails,
  emailSyncState,
  type ApplicationStatus,
} from "../../db/schema.ts";
import { createEvent, recordStatusChange } from "../applicationEvents.ts";
import { classifyEmail } from "./classify.ts";
import { matchEmailToApplication } from "./match.ts";
import type { EmailMessage, EmailTransport } from "./transport.ts";
import type { LlmProvider } from "../llm/index.ts";

export interface EmailIngestResult {
  fetched: number;
  inserted: number;
  duplicates: number;
  moved: number;
  eventsCreated: number;
  needsReview: number;
  uidValidity: number | null;
  lastUid: number | null;
}

export interface EmailIngestOpts {
  mailbox?: string;
  provider?: LlmProvider | null;
  confidenceMin?: number;
  autoMove?: boolean;
  backfillDays?: number;
  jobMailOnly?: boolean;
  now?: () => string;
}

const STATUS_ORDER: Record<Exclude<ApplicationStatus, "Rejected">, number> = {
  Saved: 0,
  Applied: 1,
  "In Process": 2,
  Interviewing: 3,
  Offer: 4,
};

function confidenceMin(): number {
  const n = Number(process.env.EMAIL_CONFIDENCE_MIN);
  return Number.isFinite(n) && n > 0 ? n : 0.8;
}

export function targetStatusForEmail(label: string): ApplicationStatus | null {
  if (label === "applied_confirmation") return "Applied";
  if (label === "interview") return "Interviewing";
  if (label === "offer") return "Offer";
  if (label === "rejection") return "Rejected";
  return null;
}

export function canMoveEmailStatus(from: ApplicationStatus, to: ApplicationStatus): boolean {
  if (from === to) return false;
  if (to === "Rejected") return from !== "Offer";
  if (from === "Rejected") return false;
  if (from === "Offer") return false;
  return STATUS_ORDER[to as Exclude<ApplicationStatus, "Rejected">] > STATUS_ORDER[from];
}

function interviewAt(message: EmailMessage): string | null {
  const ref = new Date(message.receivedAt);
  const parsed = chrono.parseDate(message.bodyText, Number.isNaN(ref.getTime()) ? new Date() : ref, {
    forwardDate: true,
  });
  return parsed ? parsed.toISOString() : null;
}

async function existingMessage(db: DbHandle, messageId: string) {
  return db.select().from(emails).where(eq(emails.messageId, messageId)).get();
}

async function readSyncState(db: DbHandle, mailbox: string) {
  return db.select().from(emailSyncState).where(eq(emailSyncState.mailbox, mailbox)).get();
}

async function writeSyncState(
  db: DbHandle,
  mailbox: string,
  uidValidity: number | null,
  lastUid: number | null,
  now: string
) {
  await db
    .insert(emailSyncState)
    .values({ mailbox, uidValidity, lastUid, lastPolledAt: now })
    .onConflictDoUpdate({
      target: emailSyncState.mailbox,
      set: { uidValidity, lastUid, lastPolledAt: now },
    })
    .run();
}

export async function ingestEmail(
  bundle: DbBundle,
  transport: EmailTransport,
  opts: EmailIngestOpts = {}
): Promise<EmailIngestResult> {
  const db = bundle.db;
  const mailbox = opts.mailbox ?? "INBOX";
  const state = await readSyncState(db, mailbox);
  let polled = await transport.listNewMessages({
    mailbox,
    sinceUid: state?.lastUid ?? null,
    uidValidity: state?.uidValidity ?? null,
  });
  const backfillDays = opts.backfillDays ?? Number(process.env.EMAIL_BACKFILL_DAYS ?? 30);
  const reset = (
    state?.uidValidity != null &&
    polled.uidValidity != null &&
    state.uidValidity !== polled.uidValidity
  );
  if (reset) {
    polled = await transport.fetchWindow(Number.isFinite(backfillDays) ? backfillDays : 30, mailbox);
  }

  const result: EmailIngestResult = {
    fetched: polled.messages.length,
    inserted: 0,
    duplicates: 0,
    moved: 0,
    eventsCreated: 0,
    needsReview: 0,
    uidValidity: polled.uidValidity,
    lastUid: polled.lastUid,
  };

  for (const message of polled.messages) {
    if (await existingMessage(db, message.messageId)) {
      result.duplicates++;
      continue;
    }

    if (opts.jobMailOnly && !/\b(application|applying|candidacy|interview|recruit(?:er|ing|ment)|hiring|offer letter)\b/i.test(
      `${message.subject} ${message.bodyText}`
    )) continue;
    const classification = await classifyEmail(message, { provider: opts.provider });
    const target = targetStatusForEmail(classification.label);
    if (opts.jobMailOnly && !target) continue;
    const match = await matchEmailToApplication(db, message);
    const confident =
      classification.confidence >= (opts.confidenceMin ?? confidenceMin()) &&
      match.confidence >= 0.8 &&
      match.applicationId != null &&
      !match.ambiguous;
    const autoMove = opts.autoMove ?? process.env.EMAIL_AUTO_MOVE === "1";

    let moved = false;
    let eventCreated = false;
    if (confident && autoMove && target && match.applicationId != null) {
      const app = await db
        .select()
        .from(applications)
        .where(eq(applications.id, match.applicationId))
        .get();
      const currentApplication = app && (!app.appliedAt || app.appliedAt <= message.receivedAt);
      if (currentApplication && canMoveEmailStatus(app.status, target)) {
        await recordStatusChange(db, app.id, target, {
          source: "email",
          note: message.subject,
          at: message.receivedAt,
        });
        moved = true;
        result.moved++;
      }
      if (currentApplication && classification.label === "interview") {
        const at = interviewAt(message);
        if (at) {
          await createEvent(db, {
            applicationId: app.id,
            kind: "interview",
            title: "Interview",
            at,
            notes: message.subject,
            source: "email",
          });
          eventCreated = true;
          result.eventsCreated++;
        }
      }
    }

    const actioned = moved || eventCreated;
    const needsReview = !actioned && !(confident && target === null);
    if (needsReview) result.needsReview++;
    await db
      .insert(emails)
      .values({
        messageId: message.messageId,
        uid: message.uid,
        mailbox: message.mailbox,
        fromAddress: message.fromAddress,
        subject: message.subject,
        bodyText: message.bodyText,
        receivedAt: message.receivedAt,
        classification: classification.label,
        confidence: classification.confidence,
        matchedApplicationId: match.applicationId,
        needsReview,
        createdAt: opts.now?.() ?? new Date().toISOString(),
      })
      .onConflictDoNothing()
      .run();
    result.inserted++;
  }

  await writeSyncState(
    db,
    mailbox,
    polled.uidValidity,
    polled.lastUid ?? (reset ? null : state?.lastUid ?? null),
    opts.now?.() ?? new Date().toISOString()
  );
  return result;
}
