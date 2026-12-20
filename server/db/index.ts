import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { createClient, type Client } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import * as schema from "./schema.ts";
import { buildMergeKey } from "../connectors/normalize.ts";

/**
 * Schema as raw DDL, kept in lockstep with schema.ts. Created on boot with
 * CREATE TABLE IF NOT EXISTS via libSQL `executeMultiple` — zero migration
 * toolchain. The DB is libSQL/SQLite: a local file in dev/tests, or a hosted
 * Turso database in production (TURSO_DATABASE_URL). If you change schema.ts,
 * mirror it here.
 */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT,
  remote INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]',
  category TEXT,
  employment_type TEXT,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_currency TEXT,
  salary_raw TEXT,
  url TEXT NOT NULL,
  description TEXT,
  posted_at TEXT,
  fetched_at TEXT NOT NULL,
  dedup_key TEXT NOT NULL,
  merge_key TEXT,
  eligibility TEXT,
  eligibility_reason TEXT,
  deadline TEXT,
  deadline_source TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_dedup_key_idx ON jobs (dedup_key);
CREATE INDEX IF NOT EXISTS jobs_source_idx ON jobs (source);
CREATE INDEX IF NOT EXISTS jobs_posted_at_idx ON jobs (posted_at);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Saved',
  notes TEXT,
  rejection_feedback TEXT,
  applied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  tailored_doc_id INTEGER,
  next_event_at TEXT,
  next_event_title TEXT,
  offer_salary TEXT,
  offer_joining_date TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS applications_job_id_idx ON applications (job_id);
CREATE INDEX IF NOT EXISTS applications_status_idx ON applications (status);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  contact_name TEXT NOT NULL,
  profile_url TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'LinkedIn',
  contact_email TEXT NOT NULL DEFAULT '',
  sent_message TEXT NOT NULL DEFAULT '',
  cv_name TEXT NOT NULL DEFAULT '',
  cv_url TEXT NOT NULL DEFAULT '',
  referral_asked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'To contact',
  requested_at TEXT,
  follow_up_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS referrals_application_idx ON referrals (application_id);

CREATE TABLE IF NOT EXISTS application_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  at TEXT NOT NULL,
  duration_minutes INTEGER,
  notes TEXT,
  source TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS application_events_application_id_idx ON application_events (application_id);
CREATE INDEX IF NOT EXISTS application_events_at_idx ON application_events (at);

CREATE TABLE IF NOT EXISTS status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  source TEXT NOT NULL,
  note TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS status_history_application_id_idx ON status_history (application_id);

CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL,
  uid INTEGER NOT NULL,
  mailbox TEXT NOT NULL,
  from_address TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  received_at TEXT NOT NULL,
  classification TEXT NOT NULL,
  confidence REAL NOT NULL,
  matched_application_id INTEGER REFERENCES applications (id) ON DELETE SET NULL,
  needs_review INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS emails_message_id_idx ON emails (message_id);
CREATE INDEX IF NOT EXISTS emails_matched_application_id_idx ON emails (matched_application_id);
CREATE INDEX IF NOT EXISTS emails_needs_review_idx ON emails (needs_review);

CREATE TABLE IF NOT EXISTS email_sync_state (
  mailbox TEXT PRIMARY KEY,
  uid_validity INTEGER,
  last_uid INTEGER,
  last_polled_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS apply_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  ats_type TEXT NOT NULL,
  apply_url TEXT NOT NULL,
  status TEXT NOT NULL,
  form_snapshot TEXT,
  answers_used TEXT,
  screenshot_path TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_at TEXT
);
CREATE INDEX IF NOT EXISTS apply_attempts_application_id_idx ON apply_attempts (application_id);
CREATE INDEX IF NOT EXISTS apply_attempts_status_idx ON apply_attempts (status);

CREATE TABLE IF NOT EXISTS saved_searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlist_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_type TEXT NOT NULL,
  slug TEXT NOT NULL,
  label TEXT
);

CREATE TABLE IF NOT EXISTS resume_profile (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile TEXT,
  file_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tailored_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  resume_markdown TEXT,
  cover_letter_markdown TEXT,
  match_score INTEGER,
  created_at TEXT NOT NULL,
  ats_score INTEGER,
  ats_matched TEXT,
  ats_missing TEXT
);

CREATE TABLE IF NOT EXISTS job_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  match_score INTEGER NOT NULL,
  archetype TEXT,
  rationale TEXT,
  dimensions TEXT,
  job_hash TEXT NOT NULL,
  profile_hash TEXT NOT NULL,
  provider TEXT,
  created_at TEXT NOT NULL,
  eligible INTEGER,
  eligibility_flags TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS job_matches_job_id_idx ON job_matches (job_id);

CREATE TABLE IF NOT EXISTS answer_bank (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  label TEXT,
  value TEXT,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS answer_bank_key_idx ON answer_bank (key);
`;

export type DbHandle = LibSQLDatabase<typeof schema>;

export interface DbBundle {
  db: DbHandle;
  /** Raw libSQL client for the few queries normalizeText can't express in SQL. */
  client: Client;
}

/**
 * Idempotent post-DDL migration: the v3 `merge_key` column for cross-source
 * collapse. Safe on a fresh DB (column present → no-op) and on a v1 DB (adds it,
 * indexes it, backfills). Backfill uses JS `buildMergeKey` (not expressible in SQL).
 */
export async function migrate(client: Client): Promise<void> {
  const info = await client.execute("PRAGMA table_info(jobs)");
  const jobCols = new Set(info.rows.map((c) => (c as Record<string, unknown>).name));
  if (!jobCols.has("merge_key")) {
    await client.execute("ALTER TABLE jobs ADD COLUMN merge_key TEXT");
  }
  await client.execute("CREATE INDEX IF NOT EXISTS jobs_merge_key_idx ON jobs (merge_key)");

  // Eligibility pre-screen columns (2026-07). NULL = unscreened; the pipeline
  // backfills lazily (regex screen in JS — not expressible in SQL).
  if (!jobCols.has("eligibility")) {
    await client.execute("ALTER TABLE jobs ADD COLUMN eligibility TEXT");
  }
  if (!jobCols.has("eligibility_reason")) {
    await client.execute("ALTER TABLE jobs ADD COLUMN eligibility_reason TEXT");
  }

  // Deadline-scan columns on jobs (2026-07/P2.1). NULL deadline_source =
  // unscanned; deadline scanning itself is a later phase, so both columns
  // stay NULL for every row here — no backfill.
  if (!jobCols.has("deadline")) {
    await client.execute("ALTER TABLE jobs ADD COLUMN deadline TEXT");
  }
  if (!jobCols.has("deadline_source")) {
    await client.execute("ALTER TABLE jobs ADD COLUMN deadline_source TEXT");
  }

  // LLM eligibility verdict columns on job_matches (2026-07); guarded like
  // applications below so partial test DBs are skipped.
  const matchInfo = await client.execute("PRAGMA table_info(job_matches)");
  if (matchInfo.rows.length) {
    const matchCols = new Set(matchInfo.rows.map((c) => (c as Record<string, unknown>).name));
    if (!matchCols.has("eligible")) {
      await client.execute("ALTER TABLE job_matches ADD COLUMN eligible INTEGER");
    }
    if (!matchCols.has("eligibility_flags")) {
      await client.execute("ALTER TABLE job_matches ADD COLUMN eligibility_flags TEXT");
    }
  }

  // Calendar columns (2026-07): ALTER only when the table pre-exists without
  // them (fresh DBs get them from SCHEMA_SQL; a jobs-only test DB is skipped).
  const appInfo = await client.execute("PRAGMA table_info(applications)");
  if (appInfo.rows.length) {
    const appCols = new Set(appInfo.rows.map((c) => (c as Record<string, unknown>).name));
    if (!appCols.has("rejection_feedback")) {
      await client.execute("ALTER TABLE applications ADD COLUMN rejection_feedback TEXT");
    }
    if (!appCols.has("next_event_at")) {
      await client.execute("ALTER TABLE applications ADD COLUMN next_event_at TEXT");
    }
    if (!appCols.has("next_event_title")) {
      await client.execute("ALTER TABLE applications ADD COLUMN next_event_title TEXT");
    }
    // Offer terms (2026-07/P2.1): free text, captured once status reaches Offer.
    if (!appCols.has("offer_salary")) {
      await client.execute("ALTER TABLE applications ADD COLUMN offer_salary TEXT");
    }
    if (!appCols.has("offer_joining_date")) {
      await client.execute("ALTER TABLE applications ADD COLUMN offer_joining_date TEXT");
    }
  }

  // Add referral detail fields without altering existing records.
  const referralInfo = await client.execute("PRAGMA table_info(referrals)");
  if (referralInfo.rows.length) {
    const columns = new Set(referralInfo.rows.map((c) => (c as Record<string, unknown>).name));
    for (const [name, definition] of [
      ["channel", "TEXT NOT NULL DEFAULT 'LinkedIn'"],
      ["contact_email", "TEXT NOT NULL DEFAULT ''"],
      ["sent_message", "TEXT NOT NULL DEFAULT ''"],
      ["cv_name", "TEXT NOT NULL DEFAULT ''"],
      ["cv_url", "TEXT NOT NULL DEFAULT ''"],
      ["referral_asked", "INTEGER NOT NULL DEFAULT 0"],
    ]) {
      if (!columns.has(name)) await client.execute(`ALTER TABLE referrals ADD COLUMN ${name} ${definition}`);
    }
  }

  // application_events + status_history tables (2026-07/P2.1). Unconditional
  // CREATE TABLE IF NOT EXISTS: fresh DBs already have them from SCHEMA_SQL
  // (no-op here); pre-P2.1 DBs get them created here. SQLite allows creating a
  // child table before its FK parent exists (checked at INSERT, not CREATE),
  // so this is also safe to run against a bare jobs-only test DB.
  await client.execute(`
    CREATE TABLE IF NOT EXISTS application_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      at TEXT NOT NULL,
      duration_minutes INTEGER,
      notes TEXT,
      source TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await client.execute(
    "CREATE INDEX IF NOT EXISTS application_events_application_id_idx ON application_events (application_id)"
  );
  await client.execute(
    "CREATE INDEX IF NOT EXISTS application_events_at_idx ON application_events (at)"
  );

  await client.execute(`
    CREATE TABLE IF NOT EXISTS status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      source TEXT NOT NULL,
      note TEXT,
      at TEXT NOT NULL
    )
  `);
  await client.execute(
    "CREATE INDEX IF NOT EXISTS status_history_application_id_idx ON status_history (application_id)"
  );

  // Email ingestion tables (2026-07/P3). Created unconditionally and safe on
  // bare jobs-only fixtures for the same reason as application_events.
  await client.execute(`
    CREATE TABLE IF NOT EXISTS emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id TEXT NOT NULL,
      uid INTEGER NOT NULL,
      mailbox TEXT NOT NULL,
      from_address TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      received_at TEXT NOT NULL,
      classification TEXT NOT NULL,
      confidence REAL NOT NULL,
      matched_application_id INTEGER REFERENCES applications (id) ON DELETE SET NULL,
      needs_review INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `);
  await client.execute("CREATE UNIQUE INDEX IF NOT EXISTS emails_message_id_idx ON emails (message_id)");
  await client.execute(
    "CREATE INDEX IF NOT EXISTS emails_matched_application_id_idx ON emails (matched_application_id)"
  );
  await client.execute("CREATE INDEX IF NOT EXISTS emails_needs_review_idx ON emails (needs_review)");

  await client.execute(`
    CREATE TABLE IF NOT EXISTS email_sync_state (
      mailbox TEXT PRIMARY KEY,
      uid_validity INTEGER,
      last_uid INTEGER,
      last_polled_at TEXT NOT NULL
    )
  `);

  // Apply worker attempts (2026-07/P4).
  await client.execute(`
    CREATE TABLE IF NOT EXISTS apply_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
      ats_type TEXT NOT NULL,
      apply_url TEXT NOT NULL,
      status TEXT NOT NULL,
      form_snapshot TEXT,
      answers_used TEXT,
      screenshot_path TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      submitted_at TEXT
    )
  `);
  await client.execute(
    "CREATE INDEX IF NOT EXISTS apply_attempts_application_id_idx ON apply_attempts (application_id)"
  );
  await client.execute("CREATE INDEX IF NOT EXISTS apply_attempts_status_idx ON apply_attempts (status)");

  // Backfills (2026-07/P2.1): only meaningful once an `applications` table
  // with rows to backfill exists — guarded like the column ALTERs above.
  // Both are set-based INSERT...SELECT...WHERE NOT EXISTS so re-running
  // migrate() never duplicates rows, and an application that already has
  // events/history is left untouched.
  if (appInfo.rows.length) {
    const now = new Date().toISOString();

    // One 'other' event per application with a scheduled next_event_at and no
    // existing application_events row yet.
    await client.execute({
      sql: `
        INSERT INTO application_events
          (application_id, kind, title, at, source, completed, created_at, updated_at)
        SELECT a.id, 'other', COALESCE(a.next_event_title, 'Next step'), a.next_event_at,
               'backfill', 0, ?, ?
        FROM applications a
        WHERE a.next_event_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM application_events e WHERE e.application_id = a.id)
      `,
      args: [now, now],
    });

    // One seed status_history row (from_status NULL) per application with no
    // existing status_history row yet.
    await client.execute({
      sql: `
        INSERT INTO status_history (application_id, from_status, to_status, source, at)
        SELECT a.id, NULL, a.status, 'backfill', COALESCE(a.updated_at, a.created_at, ?)
        FROM applications a
        WHERE NOT EXISTS (SELECT 1 FROM status_history h WHERE h.application_id = a.id)
      `,
      args: [now],
    });
  }

  // ATS gate columns on tailored_docs (2026-07/P1.2); guarded like job_matches
  // above so partial test DBs (or a DB predating tailored_docs) are skipped.
  const tailoredInfo = await client.execute("PRAGMA table_info(tailored_docs)");
  if (tailoredInfo.rows.length) {
    const tailoredCols = new Set(
      tailoredInfo.rows.map((c) => (c as Record<string, unknown>).name)
    );
    if (!tailoredCols.has("ats_score")) {
      await client.execute("ALTER TABLE tailored_docs ADD COLUMN ats_score INTEGER");
    }
    if (!tailoredCols.has("ats_matched")) {
      await client.execute("ALTER TABLE tailored_docs ADD COLUMN ats_matched TEXT");
    }
    if (!tailoredCols.has("ats_missing")) {
      await client.execute("ALTER TABLE tailored_docs ADD COLUMN ats_missing TEXT");
    }
  }

  const stale = await client.execute(
    "SELECT id, company, title FROM jobs WHERE merge_key IS NULL"
  );
  if (stale.rows.length) {
    await client.batch(
      stale.rows.map((r) => {
        const row = r as Record<string, unknown>;
        return {
          sql: "UPDATE jobs SET merge_key = ? WHERE id = ?",
          args: [
            buildMergeKey({ company: String(row.company), title: String(row.title) }),
            row.id as number,
          ],
        };
      }),
      "write"
    );
  }
}

/**
 * Open (or create) a libSQL database at `url` and ensure the schema exists.
 * - tests: `":memory:"`
 * - dev:   `"file:./data/jobfinder.db"`
 * - prod:  `"libsql://<db>.turso.io"` + authToken (Turso — persistent + free).
 */
export async function createDb(url: string, authToken?: string): Promise<DbBundle> {
  if (url.startsWith("file:")) {
    const path = url.slice("file:".length);
    if (path && path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  }
  const client = createClient(authToken ? { url, authToken } : { url });
  // Best-effort FK enforcement (local file/memory); Turso enforces server-side.
  try {
    await client.execute("PRAGMA foreign_keys = ON");
  } catch {
    /* not supported on some backends — ignore */
  }
  await client.executeMultiple(SCHEMA_SQL);
  await migrate(client);
  const db = drizzle(client, { schema });
  return { db, client };
}

/** Resolve the DB URL: Turso in prod, a local file otherwise. */
export const DEFAULT_DB_URL =
  process.env.TURSO_DATABASE_URL ||
  (process.env.JOBFINDER_DB
    ? `file:${process.env.JOBFINDER_DB}`
    : `file:${join(process.cwd(), "data", "jobfinder.db")}`);

let bundle: DbBundle | null = null;

/** Initialize the shared connection once (called at server startup). */
export async function initDb(): Promise<DbBundle> {
  if (!bundle) bundle = await createDb(DEFAULT_DB_URL, process.env.TURSO_AUTH_TOKEN);
  return bundle;
}

/** The shared connection. Throws if accessed before initDb() — call it at boot. */
export function getDb(): DbBundle {
  if (!bundle) {
    throw new Error("Database not initialized — call await initDb() before getDb()");
  }
  return bundle;
}
