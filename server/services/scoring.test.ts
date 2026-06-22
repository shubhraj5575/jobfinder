import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs, resumeProfile, jobMatches } from "../db/schema.ts";
import { scoreJob, scoreTopN, getMatchesFor, SCORE_BATCH_MAX } from "./scoring.ts";
import { MockProvider } from "./llm/index.ts";

const NOW = "2026-06-22T00:00:00.000Z";

async function seedJob(db: any, over: Record<string, unknown> = {}): Promise<number> {
  const row = await db
    .insert(jobs)
    .values({
      source: "indeed",
      sourceId: "j1",
      title: "AI Product Manager",
      company: "Acme",
      location: "Bengaluru, IN",
      url: "https://x/j1",
      description: "Own the AI roadmap.",
      fetchedAt: NOW,
      dedupKey: "k1",
      mergeKey: "m1",
      ...over,
    })
    .returning()
    .get();
  return row.id;
}

async function seedProfile(db: any, profile: Record<string, unknown> = { summary: "AI PM", skills: ["LLMs"] }) {
  await db.insert(resumeProfile).values({ profile, createdAt: NOW, updatedAt: NOW }).run();
}

function scoreResponse(score: number) {
  return JSON.stringify({
    score,
    archetype: "ai_pm",
    rationale: "Strong AI PM fit",
    dimensions: {
      skills: { score: 80, note: "good" },
      seniority: { score: 70, note: "ok" },
      domain: { score: 90, note: "great" },
      location: { score: 100, note: "India" },
    },
  });
}

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("scoreJob — no-op guards", () => {
  it("returns null when no provider is available", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const res = await scoreJob(bundle.db, id, { provider: null });
    expect(res).toBeNull();
    expect(await bundle.db.select().from(jobMatches).all()).toHaveLength(0);
  });

  it("returns null when there is no resume profile", async () => {
    const id = await seedJob(bundle.db);
    const provider = new MockProvider(scoreResponse(80));
    const res = await scoreJob(bundle.db, id, { provider });
    expect(res).toBeNull();
    expect(provider.calls).toBe(0);
  });

  it("returns null when the job does not exist", async () => {
    await seedProfile(bundle.db);
    const provider = new MockProvider(scoreResponse(80));
    expect(await scoreJob(bundle.db, 999, { provider })).toBeNull();
    expect(provider.calls).toBe(0);
  });
});

describe("scoreJob — scoring + persistence", () => {
  it("scores a job and persists the match", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(scoreResponse(82));
    const res = await scoreJob(bundle.db, id, { provider });
    expect(res).not.toBeNull();
    expect(res!.matchScore).toBe(82);
    expect(res!.archetype).toBe("ai_pm");
    expect(res!.rationale).toContain("AI PM");
    expect(res!.dimensions?.skills?.score).toBe(80);
    expect(res!.provider).toBe("mock");
    expect(provider.calls).toBe(1);
    expect(await bundle.db.select().from(jobMatches).all()).toHaveLength(1);
  });

  it("clamps the score into 0..100", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    expect((await scoreJob(bundle.db, id, { provider: new MockProvider(scoreResponse(150)) }))!.matchScore).toBe(100);
    expect((await scoreJob(bundle.db, id, { provider: new MockProvider(scoreResponse(-5)), force: true }))!.matchScore).toBe(0);
  });
});

describe("scoreJob — cache + invalidation", () => {
  it("cache hit: a second call for an unchanged (job, profile) does NOT call the LLM", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(scoreResponse(75));
    await scoreJob(bundle.db, id, { provider });
    const second = await scoreJob(bundle.db, id, { provider });
    expect(provider.calls).toBe(1); // no second LLM call
    expect(second!.matchScore).toBe(75);
  });

  it("force re-scores even on a cache hit", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(scoreResponse(75));
    await scoreJob(bundle.db, id, { provider });
    await scoreJob(bundle.db, id, { provider, force: true });
    expect(provider.calls).toBe(2);
  });

  it("re-scores when the job description changes (jobHash invalidation)", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(scoreResponse(75));
    await scoreJob(bundle.db, id, { provider });
    await bundle.db.update(jobs).set({ description: "Totally new JD" }).where(eqId(jobs, id)).run();
    await scoreJob(bundle.db, id, { provider });
    expect(provider.calls).toBe(2);
    // still exactly one row (upsert on job_id)
    expect(await bundle.db.select().from(jobMatches).all()).toHaveLength(1);
  });

  it("re-scores when the profile changes (profileHash invalidation)", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db, { summary: "v1" });
    const provider = new MockProvider(scoreResponse(75));
    await scoreJob(bundle.db, id, { provider });
    await bundle.db.update(resumeProfile).set({ profile: { summary: "v2 changed" } }).run();
    await scoreJob(bundle.db, id, { provider });
    expect(provider.calls).toBe(2);
  });
});

describe("scoreTopN + getMatchesFor", () => {
  it("scores multiple jobs, capped by SCORE_BATCH_MAX", async () => {
    await seedProfile(bundle.db);
    const ids: number[] = [];
    for (let i = 0; i < SCORE_BATCH_MAX + 3; i++) {
      ids.push(await seedJob(bundle.db, { sourceId: `j${i}`, dedupKey: `k${i}`, url: `https://x/j${i}` }));
    }
    const provider = new MockProvider(scoreResponse(60));
    const scored = await scoreTopN(bundle.db, ids, { provider });
    expect(scored.length).toBe(SCORE_BATCH_MAX);
    expect(provider.calls).toBe(SCORE_BATCH_MAX);
  });

  it("getMatchesFor returns a map of jobId -> match for scored jobs", async () => {
    const a = await seedJob(bundle.db, { sourceId: "a", dedupKey: "ka", url: "https://x/a" });
    const b = await seedJob(bundle.db, { sourceId: "b", dedupKey: "kb", url: "https://x/b" });
    await seedProfile(bundle.db);
    await scoreJob(bundle.db, a, { provider: new MockProvider(scoreResponse(88)) });
    const map = await getMatchesFor(bundle.db, [a, b]);
    expect(map.get(a)?.matchScore).toBe(88);
    expect(map.has(b)).toBe(false);
  });
});

// local helper to avoid importing drizzle eq in every test
import { eq } from "drizzle-orm";
function eqId(table: any, id: number) {
  return eq(table.id, id);
}
