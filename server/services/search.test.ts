import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { refresh } from "./refresh.ts";
import { searchJobs } from "./search.ts";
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
    url: "https://example.com/x",
    description: null,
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

describe("searchJobs cross-source collapse", () => {
  it("collapses the same company+title from two sources into one group listing both sources", async () => {
    const remotive = fakeConnector("remotive", [
      job({ source: "remotive", url: "https://remotive.com/x" }),
    ]);
    const arbeitnow = fakeConnector("arbeitnow", [
      job({ source: "arbeitnow", url: "https://arbeitnow.com/x" }),
    ]);
    await refresh(bundle.db, { connectors: [remotive, arbeitnow] });

    const res = await searchJobs(bundle.db, {});
    expect(res.total).toBe(1);
    expect(res.jobs).toHaveLength(1);
    expect([...res.jobs[0].sources].sort()).toEqual(["arbeitnow", "remotive"]);
  });

  it("picks the richest row (salary + description) as the group representative", async () => {
    const lean = fakeConnector("remotive", [
      job({ source: "remotive", url: "https://remotive.com/x", description: null, salaryMin: null }),
    ]);
    const rich = fakeConnector("arbeitnow", [
      job({
        source: "arbeitnow",
        url: "https://arbeitnow.com/x",
        description: "<p>Great role</p>",
        salaryMin: 120000,
      }),
    ]);
    await refresh(bundle.db, { connectors: [lean, rich] });

    const res = await searchJobs(bundle.db, {});
    expect(res.total).toBe(1);
    expect(res.jobs[0].salaryMin).toBe(120000);
    expect(res.jobs[0].description).toBe("<p>Great role</p>");
  });

  it("keeps refresh idempotent: running twice leaves the group count stable", async () => {
    const remotive = fakeConnector("remotive", [
      job({ source: "remotive", url: "https://remotive.com/x" }),
    ]);
    const arbeitnow = fakeConnector("arbeitnow", [
      job({ source: "arbeitnow", url: "https://arbeitnow.com/x" }),
    ]);
    await refresh(bundle.db, { connectors: [remotive, arbeitnow] });
    await refresh(bundle.db, { connectors: [remotive, arbeitnow] });
    expect((await searchJobs(bundle.db, {})).total).toBe(1);
  });

  it("filtering to one source shows only that source's listings", async () => {
    const remotive = fakeConnector("remotive", [
      job({ source: "remotive", url: "https://remotive.com/x" }),
    ]);
    const arbeitnow = fakeConnector("arbeitnow", [
      job({ source: "arbeitnow", url: "https://arbeitnow.com/x" }),
    ]);
    await refresh(bundle.db, { connectors: [remotive, arbeitnow] });

    const res = await searchJobs(bundle.db, { sources: "remotive" });
    expect(res.total).toBe(1);
    expect(res.jobs[0].sources).toEqual(["remotive"]);
  });

  it("keeps the tracked row as the group representative even when another source's row is richer", async () => {
    // Same posting on two sources, neither with salary → richness tie initially.
    const remotive = fakeConnector("remotive", [
      job({ source: "remotive", url: "https://remotive.com/x", description: "<p>d</p>" }),
    ]);
    const arbeitnow = fakeConnector("arbeitnow", [
      job({ source: "arbeitnow", url: "https://arbeitnow.com/x", description: "<p>d</p>" }),
    ]);
    await refresh(bundle.db, { connectors: [remotive, arbeitnow] });

    const rep = (await searchJobs(bundle.db, {})).jobs[0];
    // The user tracks whichever row is currently the representative.
    await bundle.client.execute({
      sql: "INSERT INTO applications (job_id, status, created_at, updated_at) VALUES (?, 'Saved', '2026-06-01', '2026-06-01')",
      args: [rep.id],
    });
    // Now the OTHER source's row becomes strictly richer (gains a salary). Without
    // a tracked-bonus the representative would flip to it, untracking the card.
    await bundle.client.execute({
      sql: "UPDATE jobs SET salary_min = 120000 WHERE id <> ?",
      args: [rep.id],
    });

    const after = (await searchJobs(bundle.db, {})).jobs[0];
    expect(after.id).toBe(rep.id); // tracked row stays the representative
    expect([...after.sources].sort()).toEqual(["arbeitnow", "remotive"]); // still collapsed
  });

  it("degrades NULL merge_key rows to their own group instead of collapsing them", async () => {
    // Simulate rows that never got a merge_key (e.g. a partial write). The
    // COALESCE guard must keep them distinct, not fold every NULL into one card.
    const insSql =
      "INSERT INTO jobs (source, source_id, title, company, url, fetched_at, dedup_key, merge_key) VALUES (?,?,?,?,?,?,?,NULL)";
    await bundle.client.execute({
      sql: insSql,
      args: ["a", "1", "Engineer", "Acme", "https://a.com/1", "2026-06-01", "d1"],
    });
    await bundle.client.execute({
      sql: insSql,
      args: ["b", "2", "Engineer", "Acme", "https://b.com/2", "2026-06-01", "d2"],
    });

    const res = await searchJobs(bundle.db, {});
    expect(res.total).toBe(2);
  });
});
