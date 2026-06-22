import { describe, it, expect } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { migrate } from "./index.ts";

/** Build a pre-merge_key ("old") jobs table with a couple of rows. */
async function oldDb(): Promise<Client> {
  const client = createClient({ url: ":memory:" });
  await client.execute(`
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
  const insertSql =
    "INSERT INTO jobs (source, source_id, title, company, url, fetched_at, dedup_key) VALUES (?,?,?,?,?,?,?)";
  await client.execute({
    sql: insertSql,
    args: ["remotive", "1", "Senior Engineer", "Acme Corp", "https://remotive.com/a", "2026-06-01", "k1"],
  });
  await client.execute({
    sql: insertSql,
    args: ["arbeitnow", "2", "Designer", "Globex", "https://arbeitnow.com/b", "2026-06-01", "k2"],
  });
  return client;
}

async function colExists(client: Client, col: string): Promise<boolean> {
  return (await client.execute("PRAGMA table_info(jobs)")).rows.some(
    (c: any) => c.name === col
  );
}

describe("migrate", () => {
  it("adds merge_key column and backfills it from company + title", async () => {
    const client = await oldDb();
    expect(await colExists(client, "merge_key")).toBe(false);

    await migrate(client);

    expect(await colExists(client, "merge_key")).toBe(true);
    const rows = (
      await client.execute("SELECT company, title, merge_key FROM jobs ORDER BY id")
    ).rows as unknown as { company: string; title: string; merge_key: string }[];
    expect(rows[0].merge_key).toBe("acme corp|senior engineer");
    expect(rows[1].merge_key).toBe("globex|designer");
  });

  it("is idempotent: running twice does not throw or clobber backfilled keys", async () => {
    const client = await oldDb();
    await migrate(client);
    await expect(migrate(client)).resolves.toBeUndefined();
    const rows = (
      await client.execute("SELECT merge_key FROM jobs ORDER BY id")
    ).rows as unknown as { merge_key: string }[];
    expect(rows[0].merge_key).toBe("acme corp|senior engineer");
  });
});
