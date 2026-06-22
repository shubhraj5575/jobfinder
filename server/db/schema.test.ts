import { describe, it, expect } from "vitest";
import { createDb } from "./index.ts";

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
