import { describe, it, expect } from "vitest";
import { createDb } from "./index.ts";

function columns(sqlite: any, table: string): string[] {
  return sqlite
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c: any) => c.name);
}

function indexes(sqlite: any, table: string): { name: string; unique: number }[] {
  return sqlite.prepare(`PRAGMA index_list(${table})`).all() as any;
}

describe("v2/v3 schema: job_matches + answer_bank", () => {
  it("creates the job_matches table with the score-cache columns", () => {
    const { sqlite } = createDb(":memory:");
    const cols = columns(sqlite, "job_matches");
    for (const c of [
      "id", "job_id", "match_score", "archetype", "rationale",
      "dimensions", "job_hash", "profile_hash", "provider", "created_at",
    ]) {
      expect(cols).toContain(c);
    }
  });

  it("enforces one match row per job (unique index on job_id)", () => {
    const { sqlite } = createDb(":memory:");
    const idx = indexes(sqlite, "job_matches");
    expect(idx.some((i) => i.unique === 1)).toBe(true);
  });

  it("creates the answer_bank table with a unique key", () => {
    const { sqlite } = createDb(":memory:");
    const cols = columns(sqlite, "answer_bank");
    for (const c of ["id", "key", "label", "value", "updated_at"]) {
      expect(cols).toContain(c);
    }
    const idx = indexes(sqlite, "answer_bank");
    expect(idx.some((i) => i.unique === 1)).toBe(true);
  });

  it("enforces unique job_id: a second match row for one job fails", () => {
    const { sqlite } = createDb(":memory:");
    sqlite
      .prepare(
        "INSERT INTO jobs (source, source_id, title, company, url, fetched_at, dedup_key) VALUES ('x','1','T','C','https://x/1','t','k')"
      )
      .run();
    sqlite
      .prepare(
        "INSERT INTO job_matches (job_id, match_score, job_hash, profile_hash, provider, created_at) VALUES (1, 50, 'h', 'p', 'mock', 't')"
      )
      .run();
    expect(() =>
      sqlite
        .prepare(
          "INSERT INTO job_matches (job_id, match_score, job_hash, profile_hash, provider, created_at) VALUES (1, 60, 'h2', 'p2', 'mock', 't')"
        )
        .run()
    ).toThrow();
  });
});
