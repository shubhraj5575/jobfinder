import { sqliteTable, text, integer, uniqueIndex, index, real } from "drizzle-orm/sqlite-core";

/**
 * Unified job listing. One row per (source, dedup_key); re-fetches upsert on
 * dedup_key so refresh is idempotent. dedup_key is per-source by design
 * (includes the source's URL host), so the same posting on two sources is two
 * rows — that's intentional v1 behaviour, not a dedup bug.
 */
export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    source: text("source").notNull(),
    sourceId: text("source_id").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    remote: integer("remote", { mode: "boolean" }).notNull().default(false),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default([]),
    category: text("category"),
    employmentType: text("employment_type"),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: text("salary_currency"),
    // Raw salary string when a source provides free-text salary (Remotive does).
    // We store it as-is and do NOT parse into min/max for v1.
    salaryRaw: text("salary_raw"),
    url: text("url").notNull(),
    description: text("description"),
    postedAt: text("posted_at"),
    fetchedAt: text("fetched_at").notNull(),
    dedupKey: text("dedup_key").notNull(),
    // Cross-source collapse key (normalized company + title, no url host). NON-unique:
    // the same posting on two sources shares a merge_key but stays two rows. Nullable
    // so older rows / partial writes degrade gracefully (see migrate()).
    mergeKey: text("merge_key"),
    // Regex eligibility pre-screen (services/eligibility.ts): pass|review|blocked.
    // NULL = not screened yet (pre-upgrade rows; backfilled lazily in the pipeline).
    // 'blocked' rows are never sent to the LLM scorer.
    eligibility: text("eligibility").$type<"pass" | "review" | "blocked">(),
    eligibilityReason: text("eligibility_reason"),
    // P2.1: scanned application/posting deadline (ISO date or datetime). NULL
    // forever until something scans for it (see deadlineSource below).
    deadline: text("deadline"),
    // Semantics: NULL = unscanned (default for all rows, incl. backfilled ones —
    // deadline scanning is out of scope for P2.1); 'none' = scanned, nothing
    // found; 'regex' = extracted via regex pass; 'llm' = extracted via LLM pass.
    deadlineSource: text("deadline_source").$type<"none" | "regex" | "llm">(),
  },
  (t) => ({
    dedupKeyIdx: uniqueIndex("jobs_dedup_key_idx").on(t.dedupKey),
    sourceIdx: index("jobs_source_idx").on(t.source),
    postedAtIdx: index("jobs_posted_at_idx").on(t.postedAt),
    mergeKeyIdx: index("jobs_merge_key_idx").on(t.mergeKey),
  })
);

export const APPLICATION_STATUSES = [
  "Saved",
  "Applied",
  "In Process",
  "Interviewing",
  "Offer",
  "Rejected",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Tracking row for a job the user is pursuing (the Kanban card). */
export const applications = sqliteTable(
  "applications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    status: text("status").$type<ApplicationStatus>().notNull().default("Saved"),
    notes: text("notes"),
    rejectionFeedback: text("rejection_feedback"),
    appliedAt: text("applied_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    tailoredDocId: integer("tailored_doc_id"),
    // Optional "next step" the user schedules (interview, follow-up, deadline).
    // Feeds the .ics download + Google Calendar link and the Kanban 📅 chip.
    nextEventAt: text("next_event_at"),
    nextEventTitle: text("next_event_title"),
    // P2.1: free-text offer terms captured once status reaches "Offer".
    offerSalary: text("offer_salary"),
    offerJoiningDate: text("offer_joining_date"),
  },
  (t) => ({
    jobIdx: uniqueIndex("applications_job_id_idx").on(t.jobId),
    statusIdx: index("applications_status_idx").on(t.status),
  })
);

/** A persisted search (keywords + filters) the user can re-run. */
export const savedSearches = sqliteTable("saved_searches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  query: text("query", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  createdAt: text("created_at").notNull(),
});

/** v3: companies to fetch directly from Greenhouse/Lever/Ashby boards. */
export const watchlistCompanies = sqliteTable("watchlist_companies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  boardType: text("board_type").$type<"greenhouse" | "lever" | "ashby">().notNull(),
  slug: text("slug").notNull(),
  label: text("label"),
});

/** v2: the parsed master resume. Single row expected. */
export const resumeProfile = sqliteTable("resume_profile", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  profile: text("profile", { mode: "json" }).$type<Record<string, unknown>>(),
  filePath: text("file_path"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** v2: per-job tailored resume + cover letter output. */
export const tailoredDocs = sqliteTable("tailored_docs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: integer("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  resumeMarkdown: text("resume_markdown"),
  coverLetterMarkdown: text("cover_letter_markdown"),
  matchScore: integer("match_score"),
  createdAt: text("created_at").notNull(),
  // P1.2: pure-coverage ATS gate score (services/ats.ts coverageScore) for the
  // KEPT doc (post-retry if a retry ran). NULL = pre-P1.2 row / not yet scored.
  atsScore: integer("ats_score"),
  atsMatched: text("ats_matched", { mode: "json" }).$type<string[]>(),
  atsMissing: text("ats_missing", { mode: "json" }).$type<string[]>(),
});

/** P2.1: source of an application_events/status_history row — who/what wrote it. */
export const EVENT_SOURCES = ["user", "pipeline", "email", "worker", "backfill"] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

/** P2.1: kind of a scheduled/logged application event. */
export const EVENT_KINDS = [
  "apply_deadline",
  "follow_up",
  "interview",
  "offer_deadline",
  "other",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** P2.1: per-application timeline of scheduled/completed events (interviews,
 * deadlines, follow-ups). Superset of the applications.next_event_at/title
 * denormalized mirror — P2.2 wires syncNextEvent to keep that mirror in sync
 * with the soonest incomplete event here. */
export const applicationEvents = sqliteTable(
  "application_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    kind: text("kind").$type<EventKind>().notNull(),
    title: text("title").notNull(),
    at: text("at").notNull(),
    durationMinutes: integer("duration_minutes"),
    notes: text("notes"),
    source: text("source").$type<EventSource>().notNull(),
    completed: integer("completed", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    applicationIdx: index("application_events_application_id_idx").on(t.applicationId),
    atIdx: index("application_events_at_idx").on(t.at),
  })
);

/** P2.1: append-only audit trail of application status transitions. Seeded
 * once per application (from_status NULL) so every application has at least
 * one row; each later PATCH-driven status change appends another. */
export const statusHistory = sqliteTable(
  "status_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    source: text("source").$type<EventSource>().notNull(),
    note: text("note"),
    at: text("at").notNull(),
  },
  (t) => ({
    applicationIdx: index("status_history_application_id_idx").on(t.applicationId),
  })
);

/** P3: parsed mailbox messages that may update application status. */
export const emails = sqliteTable(
  "emails",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    messageId: text("message_id").notNull(),
    uid: integer("uid").notNull(),
    mailbox: text("mailbox").notNull(),
    fromAddress: text("from_address").notNull(),
    subject: text("subject").notNull(),
    bodyText: text("body_text").notNull(),
    receivedAt: text("received_at").notNull(),
    classification: text("classification").notNull(),
    confidence: real("confidence").notNull(),
    matchedApplicationId: integer("matched_application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({
    messageIdx: uniqueIndex("emails_message_id_idx").on(t.messageId),
    matchedApplicationIdx: index("emails_matched_application_id_idx").on(t.matchedApplicationId),
    needsReviewIdx: index("emails_needs_review_idx").on(t.needsReview),
  })
);

/** P3: incremental IMAP state per mailbox. */
export const emailSyncState = sqliteTable("email_sync_state", {
  mailbox: text("mailbox").primaryKey(),
  uidValidity: integer("uid_validity"),
  lastUid: integer("last_uid"),
  lastPolledAt: text("last_polled_at").notNull(),
});

export const APPLY_ATTEMPT_STATUSES = [
  "queued",
  "filling",
  "needs_review",
  "approved",
  "submitting",
  "submitted",
  "failed",
  "needs_human",
  "cancelled",
] as const;
export type ApplyAttemptStatus = (typeof APPLY_ATTEMPT_STATUSES)[number];

/** P4: review-first auto-apply attempt state. */
export const applyAttempts = sqliteTable(
  "apply_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    atsType: text("ats_type").notNull(),
    applyUrl: text("apply_url").notNull(),
    status: text("status").$type<ApplyAttemptStatus>().notNull(),
    formSnapshot: text("form_snapshot", { mode: "json" }).$type<Record<string, unknown> | null>(),
    answersUsed: text("answers_used", { mode: "json" }).$type<Record<string, unknown> | null>(),
    screenshotPath: text("screenshot_path"),
    error: text("error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    submittedAt: text("submitted_at"),
  },
  (t) => ({
    applicationIdx: index("apply_attempts_application_id_idx").on(t.applicationId),
    statusIdx: index("apply_attempts_status_idx").on(t.status),
  })
);

/** One scored dimension of a job↔profile match (0..100 + a short note). */
export interface MatchDimension {
  score: number;
  note: string;
}
export interface MatchDimensions {
  skills?: MatchDimension;
  seniority?: MatchDimension;
  domain?: MatchDimension;
  location?: MatchDimension;
}

/** v2: cached AI match score for one job. Unique on job_id; (job_id, job_hash,
 * profile_hash) is the cache key so unchanged (job, profile) never re-scores. */
export const jobMatches = sqliteTable(
  "job_matches",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    matchScore: integer("match_score").notNull(),
    archetype: text("archetype"),
    rationale: text("rationale"),
    dimensions: text("dimensions", { mode: "json" }).$type<MatchDimensions>(),
    jobHash: text("job_hash").notNull(),
    profileHash: text("profile_hash").notNull(),
    provider: text("provider"),
    createdAt: text("created_at").notNull(),
    // LLM eligibility verdict vs the profile's work-auth/seniority constraints.
    // NULL = scored before this column existed (treated as eligible-unknown).
    eligible: integer("eligible", { mode: "boolean" }),
    eligibilityFlags: text("eligibility_flags", { mode: "json" }).$type<string[]>(),
  },
  (t) => ({
    jobIdx: uniqueIndex("job_matches_job_id_idx").on(t.jobId),
  })
);

/** v3: canonical application answers for quick-copy during apply. Unique key. */
export const answerBank = sqliteTable(
  "answer_bank",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    key: text("key").notNull(),
    label: text("label"),
    value: text("value"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    keyIdx: uniqueIndex("answer_bank_key_idx").on(t.key),
  })
);

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type Application = typeof applications.$inferSelect;
export type SavedSearch = typeof savedSearches.$inferSelect;
export type JobMatch = typeof jobMatches.$inferSelect;
export type AnswerBankRow = typeof answerBank.$inferSelect;
export type TailoredDoc = typeof tailoredDocs.$inferSelect;
export type ApplicationEvent = typeof applicationEvents.$inferSelect;
export type NewApplicationEvent = typeof applicationEvents.$inferInsert;
export type StatusHistoryRow = typeof statusHistory.$inferSelect;
export type NewStatusHistoryRow = typeof statusHistory.$inferInsert;
export type EmailRow = typeof emails.$inferSelect;
export type EmailSyncState = typeof emailSyncState.$inferSelect;
export type ApplyAttempt = typeof applyAttempts.$inferSelect;
