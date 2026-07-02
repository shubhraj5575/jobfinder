import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs, jobMatches, resumeProfile } from "../db/schema.ts";
import {
  selectCandidates,
  runPipeline,
  getPipelineStatus,
  _resetPipelineForTests,
} from "./pipeline.ts";
import { MockProvider } from "./llm/index.ts";
import type { Connector, NormalizedJob } from "../connectors/types.ts";

const NOW = "2026-07-02T00:00:00.000Z";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
  _resetPipelineForTests();
});

async function seedJob(over: Record<string, unknown> = {}): Promise<number> {
  const row = await bundle.db
    .insert(jobs)
    .values({
      source: "remotive",
      sourceId: String(Math.random()),
      title: "Product Manager",
      company: "Acme",
      location: "Remote",
      remote: true,
      url: `https://x/${Math.random()}`,
      description: "PM role",
      postedAt: NOW,
      fetchedAt: NOW,
      dedupKey: `k${Math.random()}`,
      ...over,
    })
    .returning()
    .get();
  return row.id;
}

async function seedProfile() {
  await bundle.db
    .insert(resumeProfile)
    .values({ profile: { summary: "BA/PM fresher" }, createdAt: NOW, updatedAt: NOW })
    .run();
}

async function seedMatch(jobId: number, score = 70) {
  await bundle.db
    .insert(jobMatches)
    .values({
      jobId,
      matchScore: score,
      jobHash: "stale",
      profileHash: "stale",
      provider: "mock",
      createdAt: NOW,
    })
    .run();
}

function scoreResponse(score: number) {
  return JSON.stringify({ score, archetype: "pm_apm", rationale: "fit", dimensions: {} });
}

function fakeConnector(jobsOut: NormalizedJob[], opts: { delayMs?: number } = {}): Connector {
  return {
    name: "fake",
    label: "Fake",
    enabled: () => true,
    fetch: async () => {
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      return jobsOut;
    },
  };
}

function normalized(over: Partial<NormalizedJob> = {}): NormalizedJob {
  return {
    source: "fake",
    sourceId: String(Math.random()),
    title: "AI Product Manager",
    company: "Globex",
    location: "Remote",
    remote: true,
    tags: [],
    category: null,
    employmentType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: `https://fake/${Math.random()}`,
    description: "Own AI products",
    postedAt: NOW,
    ...over,
  };
}

describe("selectCandidates", () => {
  it("keeps only remote jobs whose title matches a target role", async () => {
    const pm = await seedJob({ title: "Senior Product Manager" });
    const ba = await seedJob({ title: "Business Analyst" });
    await seedJob({ title: "Product Manager", remote: false }); // onsite → out
    await seedJob({ title: "Frontend Engineer" }); // wrong role → out

    const res = await selectCandidates(bundle, 10);
    expect(res.candidates).toBe(2);
    expect(new Set(res.ids)).toEqual(new Set([pm, ba]));
  });

  it("puts unscored jobs before already-scored ones and respects the limit", async () => {
    const scored = await seedJob({ title: "Product Manager", postedAt: "2026-07-01T00:00:00.000Z" });
    await seedMatch(scored);
    const fresh = await seedJob({ title: "AI Product Manager", postedAt: "2026-06-20T00:00:00.000Z" });

    const all = await selectCandidates(bundle, 10);
    expect(all.ids[0]).toBe(fresh); // unscored first despite being older

    const limited = await selectCandidates(bundle, 1);
    expect(limited.ids).toEqual([fresh]);
    expect(limited.candidates).toBe(2); // total pool still reported
  });
});

describe("runPipeline", () => {
  it("refreshes, selects remote role-matching jobs, scores them, and lands on done", async () => {
    await seedProfile();
    const provider = new MockProvider(scoreResponse(85));
    const connector = fakeConnector([
      normalized({ title: "AI Product Manager" }),
      normalized({ title: "Business Analyst", company: "Initech" }),
      normalized({ title: "Chef", company: "Bistro" }), // ingested but never scored
    ]);

    const status = await runPipeline(bundle, { connectors: [connector], provider });

    expect(status.stage).toBe("done");
    expect(status.running).toBe(false);
    expect(status.refresh?.totalUpserted).toBe(3);
    expect(status.candidates).toBe(2);
    expect(status.scored).toBe(2);
    expect(status.startedAt).toBeTruthy();
    expect(status.finishedAt).toBeTruthy();
    expect(status.error).toBeNull();
    expect(await bundle.db.select().from(jobMatches).all()).toHaveLength(2);
    expect(provider.calls).toBe(2);
  });

  it("skips fetching when refresh:false and scores what is already in the DB", async () => {
    await seedProfile();
    await seedJob({ title: "Product Manager" });
    const provider = new MockProvider(scoreResponse(70));

    const status = await runPipeline(bundle, { refresh: false, provider });

    expect(status.refresh).toBeNull();
    expect(status.scored).toBe(1);
    expect(status.stage).toBe("done");
  });

  it("still refreshes but carries a warning when no LLM provider is configured", async () => {
    await seedProfile();
    const connector = fakeConnector([normalized()]);

    const status = await runPipeline(bundle, { connectors: [connector], provider: null });

    expect(status.stage).toBe("done");
    expect(status.refresh?.totalUpserted).toBe(1);
    expect(status.scored).toBe(0);
    expect(status.warning).toMatch(/provider/i);
  });

  it("warns instead of scoring when no resume profile is saved", async () => {
    const connector = fakeConnector([normalized()]);
    const provider = new MockProvider(scoreResponse(50));

    const status = await runPipeline(bundle, { connectors: [connector], provider });

    expect(status.stage).toBe("done");
    expect(status.scored).toBe(0);
    expect(status.warning).toMatch(/profile/i);
    expect(provider.calls).toBe(0);
  });

  it("rejects a second run while one is active, then allows the next run", async () => {
    await seedProfile();
    const provider = new MockProvider(scoreResponse(60));
    const slow = fakeConnector([normalized()], { delayMs: 50 });

    const first = runPipeline(bundle, { connectors: [slow], provider });
    await expect(
      runPipeline(bundle, { connectors: [slow], provider })
    ).rejects.toThrow(/already running/i);
    const status = await first;
    expect(status.stage).toBe("done");

    // A fresh run after completion is fine.
    const again = await runPipeline(bundle, { refresh: false, provider });
    expect(again.stage).toBe("done");
  });

  it("getPipelineStatus reports live progress mid-run and the result after", async () => {
    await seedProfile();
    const provider = new MockProvider(scoreResponse(90));
    const slow = fakeConnector([normalized()], { delayMs: 40 });

    const run = runPipeline(bundle, { connectors: [slow], provider });
    const mid = getPipelineStatus();
    expect(mid.running).toBe(true);
    expect(["refresh", "score"]).toContain(mid.stage);

    await run;
    const after = getPipelineStatus();
    expect(after.running).toBe(false);
    expect(after.stage).toBe("done");
    expect(after.scored).toBe(1);
  });
});
