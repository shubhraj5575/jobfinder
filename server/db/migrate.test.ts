import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { migrate } from "./index.ts";

/** Build a pre-merge_key ("old") jobs table with a couple of rows. */
function oldDb() {
  const sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      url TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      dedup_key TEXT NOT NULL
    );
  `);
  const ins = sqlite.prepare(
    "INSERT INTO jobs (source, source_id, title, company, url, fetched_at, dedup_key) VALUES (?,?,?,?,?,?,?)"
  );
  ins.run("remotive", "1", "Senior Engineer", "Acme Corp", "https://remotive.com/a", "2026-06-01", "k1");
  ins.run("arbeitnow", "2", "Designer", "Globex", "https://arbeitnow.com/b", "2026-06-01", "k2");
  return sqlite;
}

function colExists(sqlite: Database.Database, col: string) {
  return sqlite
    .prepare("PRAGMA table_info(jobs)")
    .all()
    .some((c: any) => c.name === col);
}

describe("migrate", () => {
  it("adds merge_key column and backfills it from company + title", () => {
    const sqlite = oldDb();
    expect(colExists(sqlite, "merge_key")).toBe(false);

    migrate(sqlite);

    expect(colExists(sqlite, "merge_key")).toBe(true);
    const rows = sqlite
      .prepare("SELECT company, title, merge_key FROM jobs ORDER BY id")
      .all() as { company: string; title: string; merge_key: string }[];
    expect(rows[0].merge_key).toBe("acme corp|senior engineer");
    expect(rows[1].merge_key).toBe("globex|designer");
  });

  it("is idempotent: running twice does not throw or clobber backfilled keys", () => {
    const sqlite = oldDb();
    migrate(sqlite);
    expect(() => migrate(sqlite)).not.toThrow();
    const rows = sqlite.prepare("SELECT merge_key FROM jobs ORDER BY id").all() as {
      merge_key: string;
    }[];
    expect(rows[0].merge_key).toBe("acme corp|senior engineer");
  });
});
