import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import * as schema from "./schema.ts";
import { buildMergeKey } from "../connectors/normalize.ts";

/**
 * Schema as raw DDL, kept in lockstep with schema.ts. We create tables on boot
 * with CREATE TABLE IF NOT EXISTS instead of a migration toolchain — zero setup,
 * portable, and the whole DB is one .db file. If you change schema.ts, mirror it
 * here.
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
  merge_key TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_dedup_key_idx ON jobs (dedup_key);
CREATE INDEX IF NOT EXISTS jobs_source_idx ON jobs (source);
CREATE INDEX IF NOT EXISTS jobs_posted_at_idx ON jobs (posted_at);
-- jobs_merge_key_idx is created in migrate() instead of here: on an existing DB the
-- merge_key column doesn't exist until migrate's ALTER runs (after this DDL).

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Saved',
  notes TEXT,
  applied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  tailored_doc_id INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS applications_job_id_idx ON applications (job_id);
CREATE INDEX IF NOT EXISTS applications_status_idx ON applications (status);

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
  created_at TEXT NOT NULL
);
`;

export type DbHandle = ReturnType<typeof drizzle<typeof schema>>;

export interface DbBundle {
  db: DbHandle;
  sqlite: Database.Database;
}

/**
 * Idempotent schema migrations run after SCHEMA_SQL on every boot (server, fetch
 * script, and tests alike). Currently: the v3 `merge_key` column for cross-source
 * collapse. Safe on a fresh DB (column already present → no-op) and on the v1 DB
 * (adds the column, indexes it, and backfills existing rows). Backfill uses the
 * JS `buildMergeKey` because normalizeText isn't expressible in SQL.
 */
export function migrate(sqlite: Database.Database): void {
  const hasMergeKey = sqlite
    .prepare("PRAGMA table_info(jobs)")
    .all()
    .some((c: any) => c.name === "merge_key");
  if (!hasMergeKey) {
    sqlite.exec("ALTER TABLE jobs ADD COLUMN merge_key TEXT");
  }
  sqlite.exec("CREATE INDEX IF NOT EXISTS jobs_merge_key_idx ON jobs (merge_key)");

  const stale = sqlite
    .prepare("SELECT id, company, title FROM jobs WHERE merge_key IS NULL")
    .all() as { id: number; company: string; title: string }[];
  if (stale.length) {
    const upd = sqlite.prepare("UPDATE jobs SET merge_key = ? WHERE id = ?");
    const backfill = sqlite.transaction((rows: typeof stale) => {
      for (const r of rows) {
        upd.run(buildMergeKey({ company: r.company, title: r.title }), r.id);
      }
    });
    backfill(stale);
  }
}

/**
 * Open (or create) a SQLite database at `path` and ensure the schema exists.
 * Pass ":memory:" or a temp path in tests; the app uses an on-disk file so
 * data (saved searches, tracking) survives restarts.
 */
export function createDb(path: string): DbBundle {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(SCHEMA_SQL);
  migrate(sqlite);
  const db = drizzle(sqlite, { schema });
  return { db, sqlite };
}

export const DEFAULT_DB_PATH =
  process.env.JOBFINDER_DB ?? join(process.cwd(), "data", "jobfinder.db");

let singleton: DbBundle | null = null;

/** Lazily-created shared connection for the running server. */
export function getDb(): DbBundle {
  if (!singleton) singleton = createDb(DEFAULT_DB_PATH);
  return singleton;
}
