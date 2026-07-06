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

/** Build a pre-calendar ("old") applications table alongside jobs. */
async function oldDbWithApplications(): Promise<Client> {
  const client = await oldDb();
  await client.execute(`
    CREATE TABLE applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Saved',
      notes TEXT,
      applied_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      tailored_doc_id INTEGER
    );
  `);
  await client.execute(
    "INSERT INTO applications (job_id, created_at, updated_at) VALUES (1, 't', 't')"
  );
  return client;
}

async function appColExists(client: Client, col: string): Promise<boolean> {
  return (await client.execute("PRAGMA table_info(applications)")).rows.some(
    (c: any) => c.name === col
  );
}

/** Build a pre-P1.2 ("old") tailored_docs table alongside jobs, without the
 *  ats_score/ats_matched/ats_missing columns. */
async function oldDbWithTailoredDocs(): Promise<Client> {
  const client = await oldDb();
  await client.execute(`
    CREATE TABLE tailored_docs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      resume_markdown TEXT,
      cover_letter_markdown TEXT,
      match_score INTEGER,
      created_at TEXT NOT NULL
    );
  `);
  await client.execute(
    "INSERT INTO tailored_docs (job_id, resume_markdown, cover_letter_markdown, match_score, created_at) VALUES (1, '# Resume', 'Dear team,', 87, 't')"
  );
  return client;
}

async function tailoredColExists(client: Client, col: string): Promise<boolean> {
  return (await client.execute("PRAGMA table_info(tailored_docs)")).rows.some(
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

  it("adds next_event_at/next_event_title to a pre-calendar applications table", async () => {
    const client = await oldDbWithApplications();
    expect(await appColExists(client, "next_event_at")).toBe(false);

    await migrate(client);

    expect(await appColExists(client, "next_event_at")).toBe(true);
    expect(await appColExists(client, "next_event_title")).toBe(true);
    // Existing rows survive with NULL event fields.
    const row = (
      await client.execute("SELECT next_event_at, next_event_title FROM applications")
    ).rows[0] as any;
    expect(row.next_event_at).toBeNull();
    expect(row.next_event_title).toBeNull();
  });

  it("adds eligibility columns to a pre-screening jobs table (NULL = unscreened)", async () => {
    const client = await oldDb();
    expect(await colExists(client, "eligibility")).toBe(false);

    await migrate(client);

    expect(await colExists(client, "eligibility")).toBe(true);
    expect(await colExists(client, "eligibility_reason")).toBe(true);
    const row = (await client.execute("SELECT eligibility FROM jobs LIMIT 1")).rows[0] as any;
    expect(row.eligibility).toBeNull();
  });

  it("adds eligible/eligibility_flags to a pre-upgrade job_matches table", async () => {
    const client = await oldDb();
    await client.execute(`
      CREATE TABLE job_matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER NOT NULL,
        match_score INTEGER NOT NULL,
        job_hash TEXT NOT NULL,
        profile_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    await migrate(client);
    const cols = new Set(
      (await client.execute("PRAGMA table_info(job_matches)")).rows.map((c: any) => c.name)
    );
    expect(cols.has("eligible")).toBe(true);
    expect(cols.has("eligibility_flags")).toBe(true);
    await expect(migrate(client)).resolves.toBeUndefined(); // idempotent
  });

  it("calendar-column migration is idempotent and tolerates a DB with no applications table", async () => {
    const bare = await oldDb(); // jobs only — migrate() must not throw
    await expect(migrate(bare)).resolves.toBeUndefined();

    const client = await oldDbWithApplications();
    await migrate(client);
    await expect(migrate(client)).resolves.toBeUndefined();
    expect(await appColExists(client, "next_event_at")).toBe(true);
  });

  it("adds ats_score/ats_matched/ats_missing to a pre-P1.2 tailored_docs table", async () => {
    const client = await oldDbWithTailoredDocs();
    expect(await tailoredColExists(client, "ats_score")).toBe(false);
    expect(await tailoredColExists(client, "ats_matched")).toBe(false);
    expect(await tailoredColExists(client, "ats_missing")).toBe(false);

    await migrate(client);

    expect(await tailoredColExists(client, "ats_score")).toBe(true);
    expect(await tailoredColExists(client, "ats_matched")).toBe(true);
    expect(await tailoredColExists(client, "ats_missing")).toBe(true);

    // Existing rows survive with NULL ats fields, other columns untouched.
    const row = (
      await client.execute(
        "SELECT resume_markdown, match_score, ats_score, ats_matched, ats_missing FROM tailored_docs"
      )
    ).rows[0] as any;
    expect(row.resume_markdown).toBe("# Resume");
    expect(row.match_score).toBe(87);
    expect(row.ats_score).toBeNull();
    expect(row.ats_matched).toBeNull();
    expect(row.ats_missing).toBeNull();
  });

  it("ats column migration is idempotent and tolerates a DB with no tailored_docs table", async () => {
    const bare = await oldDb(); // jobs only — migrate() must not throw
    await expect(migrate(bare)).resolves.toBeUndefined();

    const client = await oldDbWithTailoredDocs();
    await migrate(client);
    await expect(migrate(client)).resolves.toBeUndefined();
    expect(await tailoredColExists(client, "ats_score")).toBe(true);
  });
});
