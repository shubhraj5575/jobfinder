import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs } from "../db/schema.ts";
import { refresh, UPSERT_CHUNK_SIZE } from "./refresh.ts";
import type { Connector, NormalizedJob } from "../connectors/types.ts";

function job(over: Partial<NormalizedJob> = {}): NormalizedJob {
  return {
    source: "fake",
    sourceId: "1",
    title: "Engineer",
    company: "Acme",
    location: "Worldwide",
    remote: true,
    tags: [],
    category: null,
    employmentType: "full_time",
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: "https://remotive.com/x",
    description: "<p>hi</p>",
    postedAt: "2026-06-01T00:00:00.000Z",
    ...over,
  };
}

function fakeConnector(name: string, jobsOut: NormalizedJob[]): Connector {
  return { name, label: name, enabled: () => true, fetch: async () => jobsOut };
}

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

async function rowCount() {
  return (await bundle.db.select().from(jobs).all()).length;
}

describe("refresh", () => {
  it("inserts normalized jobs and reports per-source counts", async () => {
    const c = fakeConnector("fake", [
      job({ sourceId: "1", url: "https://remotive.com/a" }),
      job({ sourceId: "2", title: "Designer", url: "https://remotive.com/b" }),
    ]);
    const result = await refresh(bundle, { connectors: [c] });
    expect(await rowCount()).toBe(2);
    expect(result.sources[0]).toMatchObject({ source: "fake", status: "ok", count: 2 });
  });

  it("is idempotent: running twice keeps the row count stable", async () => {
    const c = fakeConnector("fake", [
      job({ sourceId: "1", url: "https://remotive.com/a" }),
      job({ sourceId: "2", title: "Designer", url: "https://remotive.com/b" }),
    ]);
    await refresh(bundle, { connectors: [c] });
    await refresh(bundle, { connectors: [c] });
    expect(await rowCount()).toBe(2);
  });

  it("updates fetched_at (and mutable fields) on re-fetch instead of duplicating", async () => {
    const c1 = fakeConnector("fake", [job({ description: "<p>old</p>" })]);
    await refresh(bundle, { connectors: [c1], now: () => "2026-06-01T00:00:00.000Z" });

    const c2 = fakeConnector("fake", [job({ description: "<p>new</p>" })]);
    await refresh(bundle, { connectors: [c2], now: () => "2026-06-02T00:00:00.000Z" });

    const rows = await bundle.db.select().from(jobs).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe("<p>new</p>");
    expect(rows[0].fetchedAt).toBe("2026-06-02T00:00:00.000Z");
  });

  it("keeps the same posting from two sources as two rows (per-source dedup)", async () => {
    const remotive = fakeConnector("remotive", [
      job({ source: "remotive", url: "https://remotive.com/x" }),
    ]);
    const arbeitnow = fakeConnector("arbeitnow", [
      job({ source: "arbeitnow", url: "https://www.arbeitnow.com/x" }),
    ]);
    await refresh(bundle, { connectors: [remotive, arbeitnow] });
    expect(await rowCount()).toBe(2);
  });

  it("collapses duplicate dedup keys within a single fetch", async () => {
    const c = fakeConnector("fake", [
      job({ sourceId: "1", url: "https://remotive.com/a" }),
      job({ sourceId: "1", url: "https://remotive.com/a" }),
    ]);
    await refresh(bundle, { connectors: [c] });
    expect(await rowCount()).toBe(1);
  });

  it("records a disabled connector as skipped", async () => {
    const disabled: Connector = {
      name: "adzuna",
      label: "Adzuna",
      enabled: () => false,
      fetch: async () => [job()],
    };
    const result = await refresh(bundle, { connectors: [disabled] });
    expect(await rowCount()).toBe(0);
    expect(result.sources[0]).toMatchObject({ source: "adzuna", status: "skipped", count: 0 });
  });

  it("one failing source does not abort the others", async () => {
    const bad: Connector = {
      name: "bad",
      label: "Bad",
      enabled: () => true,
      fetch: async () => {
        throw new Error("network down");
      },
    };
    const good = fakeConnector("good", [job({ url: "https://remotive.com/a" })]);
    const result = await refresh(bundle, { connectors: [bad, good] });
    expect(await rowCount()).toBe(1);
    const byName = Object.fromEntries(result.sources.map((s) => [s.source, s]));
    expect(byName.bad.status).toBe("error");
    expect(byName.bad.error).toContain("network down");
    expect(byName.good.status).toBe("ok");
  });
});

describe("refresh — eligibility pre-screen at upsert", () => {
  it("stamps pass/blocked eligibility on inserted rows", async () => {
    const c = fakeConnector("fake", [
      job({ sourceId: "1", url: "https://remotive.com/a", description: "Great entry-level role." }),
      job({
        sourceId: "2",
        title: "Business Analyst",
        url: "https://remotive.com/b",
        description: "Must be a U.S. citizen with an active security clearance.",
      }),
    ]);
    await refresh(bundle, { connectors: [c] });
    const rows = await bundle.db.select().from(jobs).all();
    const open = rows.find((r) => r.sourceId === "1")!;
    const closed = rows.find((r) => r.sourceId === "2")!;
    expect(open.eligibility).toBe("pass");
    expect(closed.eligibility).toBe("blocked");
    expect(closed.eligibilityReason).toMatch(/citizen/i);
  });

  it("re-screens on re-fetch when the description changes", async () => {
    const before = job({ sourceId: "1", url: "https://remotive.com/a", description: "Open to all." });
    await refresh(bundle, { connectors: [fakeConnector("fake", [before])] });
    const after = { ...before, description: "US citizens only." };
    await refresh(bundle, { connectors: [fakeConnector("fake", [after])] });
    const row = (await bundle.db.select().from(jobs).all())[0];
    expect(row.eligibility).toBe("blocked");
  });
});

describe("refresh — deadline extraction at upsert", () => {
  it("writes regex deadlines and none markers through the batched upsert", async () => {
    const c = fakeConnector("fake", [
      job({
        sourceId: "1",
        url: "https://remotive.com/a",
        postedAt: "2026-07-01T00:00:00.000Z",
        description: "Apply by July 20, 2026.",
      }),
      job({
        sourceId: "2",
        title: "Designer",
        url: "https://remotive.com/b",
        postedAt: "2026-07-01T00:00:00.000Z",
        description: "Rolling applications with no deadline listed.",
      }),
    ]);

    await refresh(bundle, { connectors: [c] });

    const rows = await bundle.db.select().from(jobs).all();
    const withDeadline = rows.find((r) => r.sourceId === "1")!;
    const withoutDeadline = rows.find((r) => r.sourceId === "2")!;
    expect(withDeadline.deadline).toBe("2026-07-20");
    expect(withDeadline.deadlineSource).toBe("regex");
    expect(withoutDeadline.deadline).toBeNull();
    expect(withoutDeadline.deadlineSource).toBe("none");
  });
});

describe("refresh — batched upsert", () => {
  it("within a single refresh, two fetched jobs with the same dedupKey: last one wins, one row", async () => {
    const c = fakeConnector("fake", [
      job({ sourceId: "1", url: "https://remotive.com/a", description: "<p>old</p>" }),
      job({ sourceId: "1", url: "https://remotive.com/a", description: "<p>new</p>" }),
    ]);
    await refresh(bundle, { connectors: [c] });
    const rows = await bundle.db.select().from(jobs).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe("<p>new</p>");
  });

  it("chunks client.batch calls at UPSERT_CHUNK_SIZE rows per call", async () => {
    const N = 2.5 * UPSERT_CHUNK_SIZE; // e.g. 250 when chunk size is 100
    const manyJobs = Array.from({ length: N }, (_, i) =>
      job({ sourceId: String(i), title: `Engineer ${i}`, url: `https://remotive.com/job-${i}` })
    );
    const c = fakeConnector("fake", manyJobs);

    let batchCalls = 0;
    const origBatch = bundle.client.batch.bind(bundle.client);
    const spiedClient = new Proxy(bundle.client, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return (...args: Parameters<typeof origBatch>) => {
            batchCalls++;
            return origBatch(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const result = await refresh({ db: bundle.db, client: spiedClient }, { connectors: [c] });
    expect(batchCalls).toBe(Math.ceil(N / UPSERT_CHUNK_SIZE));
    expect(result.sources[0]).toMatchObject({ status: "ok", count: N });
    expect(await rowCount()).toBe(N);
  });

  it("round-trips boolean/json column modes: raw-SQL write reads back through drizzle", async () => {
    const c = fakeConnector("fake", [
      job({ sourceId: "1", url: "https://remotive.com/a", remote: true, tags: ["python", "remote"] }),
    ]);
    await refresh(bundle, { connectors: [c] });
    const rows = await bundle.db.select().from(jobs).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].remote).toBe(true);
    expect(rows[0].tags).toEqual(["python", "remote"]);
  });

  it("does not call client.batch when a connector yields zero jobs", async () => {
    const c = fakeConnector("empty", []);
    let batchCalls = 0;
    const origBatch = bundle.client.batch.bind(bundle.client);
    const spiedClient = new Proxy(bundle.client, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return (...args: Parameters<typeof origBatch>) => {
            batchCalls++;
            return origBatch(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const result = await refresh({ db: bundle.db, client: spiedClient }, { connectors: [c] });
    expect(batchCalls).toBe(0);
    expect(result.sources[0]).toMatchObject({ status: "ok", count: 0 });
  });
});
