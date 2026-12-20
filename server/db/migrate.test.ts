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

/** Build a pre-P2.1 ("old") applications table: post-calendar shape (has
 *  next_event_at/next_event_title) but lacks offer_salary/offer_joining_date
 *  and the application_events/status_history tables. Two rows: one with a
 *  scheduled next event + title, one with neither. */
async function oldDbPreP2(): Promise<Client> {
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
      tailored_doc_id INTEGER,
      next_event_at TEXT,
      next_event_title TEXT
    );
  `);
  await client.execute(
    "INSERT INTO applications (job_id, status, created_at, updated_at, next_event_at, next_event_title) VALUES (1, 'Applied', 't1', 'u1', '2026-07-10T09:00:00.000Z', 'Phone screen')"
  );
  await client.execute(
    "INSERT INTO applications (job_id, status, created_at, updated_at, next_event_at, next_event_title) VALUES (2, 'Saved', 't2', 'u2', NULL, NULL)"
  );
  return client;
}

async function tableExists(client: Client, table: string): Promise<boolean> {
  const r = await client.execute({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    args: [table],
  });
  return r.rows.length > 0;
}

async function indexExists(client: Client, table: string, index: string): Promise<boolean> {
  const r = await client.execute(`PRAGMA index_list(${table})`);
  return r.rows.some((row: any) => row.name === index);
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

describe("migrate: P2.1 application_events + status_history + deadline/offer columns", () => {
  it("adds deadline/deadline_source to a pre-P2.1 jobs table", async () => {
    const client = await oldDb();
    expect(await colExists(client, "deadline")).toBe(false);
    expect(await colExists(client, "deadline_source")).toBe(false);

    await migrate(client);

    expect(await colExists(client, "deadline")).toBe(true);
    expect(await colExists(client, "deadline_source")).toBe(true);
    const rows = (await client.execute("SELECT deadline, deadline_source FROM jobs")).rows as any;
    for (const r of rows) {
      expect(r.deadline).toBeNull();
      expect(r.deadline_source).toBeNull();
    }
  });

  it("adds offer_salary/offer_joining_date to a pre-P2.1 applications table", async () => {
    const client = await oldDbPreP2();
    expect(await appColExists(client, "offer_salary")).toBe(false);
    expect(await appColExists(client, "offer_joining_date")).toBe(false);

    await migrate(client);

    expect(await appColExists(client, "offer_salary")).toBe(true);
    expect(await appColExists(client, "offer_joining_date")).toBe(true);
    const rows = (
      await client.execute("SELECT offer_salary, offer_joining_date FROM applications")
    ).rows as any;
    for (const r of rows) {
      expect(r.offer_salary).toBeNull();
      expect(r.offer_joining_date).toBeNull();
    }
  });

  it("creates application_events and status_history tables with their indexes", async () => {
    const client = await oldDbPreP2();
    expect(await tableExists(client, "application_events")).toBe(false);
    expect(await tableExists(client, "status_history")).toBe(false);

    await migrate(client);

    expect(await tableExists(client, "application_events")).toBe(true);
    expect(await tableExists(client, "status_history")).toBe(true);
    expect(await indexExists(client, "application_events", "application_events_application_id_idx")).toBe(
      true
    );
    expect(await indexExists(client, "application_events", "application_events_at_idx")).toBe(true);
    expect(await indexExists(client, "status_history", "status_history_application_id_idx")).toBe(
      true
    );
  });

  it("tolerates a bare jobs-only DB (no applications table) when creating the new tables", async () => {
    const bare = await oldDb();
    await expect(migrate(bare)).resolves.toBeUndefined();
    expect(await tableExists(bare, "application_events")).toBe(true);
    expect(await tableExists(bare, "status_history")).toBe(true);
  });

  it("backfills exactly one 'other' event for the application with next_event_at, none for the other", async () => {
    const client = await oldDbPreP2();

    await migrate(client);

    const events = (
      await client.execute(
        "SELECT application_id, kind, title, at, source, completed FROM application_events ORDER BY application_id"
      )
    ).rows as any[];
    expect(events).toHaveLength(1);
    expect(events[0].application_id).toBe(1);
    expect(events[0].kind).toBe("other");
    expect(events[0].title).toBe("Phone screen");
    expect(events[0].at).toBe("2026-07-10T09:00:00.000Z");
    expect(events[0].source).toBe("backfill");
    expect(events[0].completed).toBe(0);
  });

  it("backfills a title fallback of 'Next step' when next_event_title is NULL", async () => {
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
        tailored_doc_id INTEGER,
        next_event_at TEXT,
        next_event_title TEXT
      );
    `);
    await client.execute(
      "INSERT INTO applications (job_id, status, created_at, updated_at, next_event_at, next_event_title) VALUES (1, 'Applied', 't', 'u', '2026-07-11T00:00:00.000Z', NULL)"
    );

    await migrate(client);

    const row = (
      await client.execute("SELECT title FROM application_events")
    ).rows[0] as any;
    expect(row.title).toBe("Next step");
  });

  it("backfills one seed status_history row per application (NULL from_status, current to_status)", async () => {
    const client = await oldDbPreP2();

    await migrate(client);

    const rows = (
      await client.execute(
        "SELECT application_id, from_status, to_status, source, at FROM status_history ORDER BY application_id"
      )
    ).rows as any[];
    expect(rows).toHaveLength(2);
    expect(rows[0].application_id).toBe(1);
    expect(rows[0].from_status).toBeNull();
    expect(rows[0].to_status).toBe("Applied");
    expect(rows[0].source).toBe("backfill");
    expect(rows[0].at).toBe("u1"); // COALESCE(updated_at, created_at, now)
    expect(rows[1].application_id).toBe(2);
    expect(rows[1].from_status).toBeNull();
    expect(rows[1].to_status).toBe("Saved");
  });

  it("re-running migrate() does not duplicate backfilled events or history rows", async () => {
    const client = await oldDbPreP2();
    await migrate(client);
    await expect(migrate(client)).resolves.toBeUndefined();

    const eventCount = (
      await client.execute("SELECT COUNT(*) n FROM application_events")
    ).rows[0] as any;
    const historyCount = (
      await client.execute("SELECT COUNT(*) n FROM status_history")
    ).rows[0] as any;
    expect(eventCount.n).toBe(1);
    expect(historyCount.n).toBe(2);
  });

  it("leaves an application that already has events/history untouched by the backfill", async () => {
    const client = await oldDbPreP2();
    // Application 1 QUALIFIES for the event backfill (has next_event_at), but
    // already has a user-authored event and history row before migrate() ever
    // runs (tables must be created manually here since this old fixture
    // predates them). The NOT EXISTS guard — not the next_event_at predicate —
    // is what must protect it.
    await client.execute(`
      CREATE TABLE application_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        application_id INTEGER NOT NULL,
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
    `);
    await client.execute(`
      CREATE TABLE status_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        application_id INTEGER NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        source TEXT NOT NULL,
        note TEXT,
        at TEXT NOT NULL
      );
    `);
    await client.execute(
      "INSERT INTO application_events (application_id, kind, title, at, source, completed, created_at, updated_at) VALUES (1, 'interview', 'Onsite', '2026-08-01T00:00:00.000Z', 'user', 0, 't', 't')"
    );
    await client.execute(
      "INSERT INTO status_history (application_id, from_status, to_status, source, at) VALUES (1, 'Saved', 'Applied', 'user', 't')"
    );

    await migrate(client);

    // App 1 qualified for both backfills (next_event_at set, no prior guard
    // trip) but already had rows — no 'backfill' row was added for it.
    const events = (
      await client.execute(
        "SELECT application_id, source FROM application_events WHERE application_id = 1"
      )
    ).rows as any[];
    expect(events).toHaveLength(1);
    expect(events[0].source).toBe("user");

    const history = (
      await client.execute(
        "SELECT application_id, source FROM status_history WHERE application_id = 1"
      )
    ).rows as any[];
    expect(history).toHaveLength(1);
    expect(history[0].source).toBe("user");

    // App 2 (no next_event_at, no pre-existing rows) still gets its seed
    // status_history row but no event (it never qualified for that backfill).
    const app2Events = (
      await client.execute("SELECT * FROM application_events WHERE application_id = 2")
    ).rows;
    expect(app2Events).toHaveLength(0);
    const app2History = (
      await client.execute("SELECT to_status FROM status_history WHERE application_id = 2")
    ).rows as any[];
    expect(app2History).toHaveLength(1);
    expect(app2History[0].to_status).toBe("Saved");
  });
});

describe("migrate: P3 email ingestion tables", () => {
  it("creates emails and email_sync_state on a pre-P3 database", async () => {
    const client = await oldDbPreP2();
    expect(await tableExists(client, "emails")).toBe(false);
    expect(await tableExists(client, "email_sync_state")).toBe(false);

    await migrate(client);

    expect(await tableExists(client, "emails")).toBe(true);
    expect(await tableExists(client, "email_sync_state")).toBe(true);
    expect(await indexExists(client, "emails", "emails_message_id_idx")).toBe(true);
    expect(await indexExists(client, "emails", "emails_matched_application_id_idx")).toBe(true);
    expect(await indexExists(client, "emails", "emails_needs_review_idx")).toBe(true);
  });

  it("email table migration is idempotent and tolerates a bare jobs-only DB", async () => {
    const bare = await oldDb();
    await expect(migrate(bare)).resolves.toBeUndefined();
    await expect(migrate(bare)).resolves.toBeUndefined();
    expect(await tableExists(bare, "emails")).toBe(true);
    expect(await tableExists(bare, "email_sync_state")).toBe(true);
  });
});

describe("migrate: P4 apply_attempts", () => {
  it("creates apply_attempts and indexes on a pre-P4 database", async () => {
    const client = await oldDbPreP2();
    expect(await tableExists(client, "apply_attempts")).toBe(false);

    await migrate(client);

    expect(await tableExists(client, "apply_attempts")).toBe(true);
    expect(await indexExists(client, "apply_attempts", "apply_attempts_application_id_idx")).toBe(true);
    expect(await indexExists(client, "apply_attempts", "apply_attempts_status_idx")).toBe(true);
  });

  it("apply_attempts migration is idempotent on a bare jobs-only DB", async () => {
    const bare = await oldDb();
    await expect(migrate(bare)).resolves.toBeUndefined();
    await expect(migrate(bare)).resolves.toBeUndefined();
    expect(await tableExists(bare, "apply_attempts")).toBe(true);
  });
});


describe("referral detail migration", () => {
  it("adds detail fields while preserving existing referral records", async () => {
    const { createDb } = await import("./index.ts");
    const bundle = await createDb(":memory:");
    await bundle.client.execute("DROP TABLE referrals");
    await bundle.client.execute(`CREATE TABLE referrals (id INTEGER PRIMARY KEY, application_id INTEGER NOT NULL, contact_name TEXT NOT NULL, profile_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'To contact', requested_at TEXT, follow_up_at TEXT, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await bundle.client.execute("INSERT INTO referrals (id,application_id,contact_name,status,created_at,updated_at) VALUES (1,1,'Existing','Invitation sent','t','t')");
    await migrate(bundle.client);
    const rows = await bundle.client.execute("SELECT contact_name, channel, sent_message, referral_asked FROM referrals");
    expect(rows.rows[0]).toMatchObject({ contact_name: "Existing", channel: "LinkedIn", sent_message: "", referral_asked: 0 });
    bundle.client.close();
  });
});
