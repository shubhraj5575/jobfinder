import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs, resumeProfile, jobMatches } from "../db/schema.ts";
import { scoreJob, scoreTopN, getMatchesFor, listMatches, SCORE_BATCH_MAX } from "./scoring.ts";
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

function scoreResponseWithDeadline(score: number, deadline: string | null) {
  return JSON.stringify({
    score,
    archetype: "ai_pm",
    rationale: "Strong AI PM fit",
    dimensions: {},
    deadline,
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

  it("writes an LLM deadline only when regex found none", async () => {
    const id = await seedJob(bundle.db, { deadlineSource: "none", deadline: null });
    await seedProfile(bundle.db);
    await scoreJob(bundle.db, id, {
      provider: new MockProvider(scoreResponseWithDeadline(82, "2026-07-30")),
    });
    let job = await bundle.db.select().from(jobs).where(eqId(jobs, id)).get();
    expect(job?.deadline).toBe("2026-07-30");
    expect(job?.deadlineSource).toBe("llm");

    const regexId = await seedJob(bundle.db, {
      sourceId: "regex",
      dedupKey: "regex",
      url: "https://x/regex",
      deadline: "2026-07-20",
      deadlineSource: "regex",
    });
    await scoreJob(bundle.db, regexId, {
      provider: new MockProvider(scoreResponseWithDeadline(82, "2026-08-01")),
    });
    job = await bundle.db.select().from(jobs).where(eqId(jobs, regexId)).get();
    expect(job?.deadline).toBe("2026-07-20");
    expect(job?.deadlineSource).toBe("regex");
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

describe("scoring — expanded archetypes", () => {
  it("buildPrompt lists the strategy_consulting and bizops_operations archetypes", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    let seenPrompt = "";
    const provider = new MockProvider((prompt) => {
      seenPrompt = prompt;
      return scoreResponse(80);
    });
    await scoreJob(bundle.db, id, { provider });
    expect(seenPrompt).toContain("strategy_consulting");
    expect(seenPrompt).toContain("bizops_operations");
    expect(seenPrompt).toContain('"deadline"');
  });

  it("parseScore accepts archetype: bizops_operations", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(
      JSON.stringify({
        score: 77,
        archetype: "bizops_operations",
        rationale: "Ops fit",
        dimensions: {},
      })
    );
    const res = await scoreJob(bundle.db, id, { provider });
    expect(res!.archetype).toBe("bizops_operations");
  });

  it("parseScore accepts archetype: strategy_consulting", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(
      JSON.stringify({
        score: 77,
        archetype: "strategy_consulting",
        rationale: "Consulting fit",
        dimensions: {},
      })
    );
    const res = await scoreJob(bundle.db, id, { provider });
    expect(res!.archetype).toBe("strategy_consulting");
  });
});

describe("eligibility verdict from the LLM", () => {
  it("parses and persists eligibility.eligible + flags", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(
      JSON.stringify({
        score: 90,
        archetype: "ai_pm",
        rationale: "fit",
        dimensions: {},
        eligibility: { eligible: false, flags: ["US citizenship required"] },
      })
    );
    const res = await scoreJob(bundle.db, id, { provider });
    expect(res!.eligible).toBe(false);
    expect(res!.eligibilityFlags).toEqual(["US citizenship required"]);
  });

  it("stores NULL eligibility when the model omits it (backwards compatible)", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const res = await scoreJob(bundle.db, id, { provider: new MockProvider(scoreResponse(70)) });
    expect(res!.eligible).toBeNull();
    expect(res!.eligibilityFlags).toBeNull();
  });
});

describe("listMatches — ranked + eligibility-filtered", () => {
  async function seedMatchRow(jobId: number, score: number, eligible: boolean | null = null) {
    await bundle.db
      .insert(jobMatches)
      .values({ jobId, matchScore: score, jobHash: "h", profileHash: "p", createdAt: NOW, eligible })
      .run();
  }

  it("returns scored jobs best-first with the match attached", async () => {
    const lo = await seedJob(bundle.db, { sourceId: "lo", dedupKey: "klo", url: "https://x/lo" });
    const hi = await seedJob(bundle.db, { sourceId: "hi", dedupKey: "khi", url: "https://x/hi" });
    await seedMatchRow(lo, 55);
    await seedMatchRow(hi, 91);
    const out = await listMatches(bundle.db, 50);
    expect(out.map((j: any) => j.id)).toEqual([hi, lo]);
    expect((out[0] as any).match.matchScore).toBe(91);
  });

  it("hides regex-blocked jobs and LLM-ineligible matches; keeps NULL/unknown", async () => {
    const ok = await seedJob(bundle.db, { sourceId: "ok", dedupKey: "kok", url: "https://x/ok", eligibility: "pass" });
    const blocked = await seedJob(bundle.db, {
      sourceId: "bl", dedupKey: "kbl", url: "https://x/bl",
      eligibility: "blocked", eligibilityReason: "US citizens only",
    });
    const inelig = await seedJob(bundle.db, { sourceId: "in", dedupKey: "kin", url: "https://x/in" });
    const unknown = await seedJob(bundle.db, { sourceId: "un", dedupKey: "kun", url: "https://x/un" });
    await seedMatchRow(ok, 90, true);
    await seedMatchRow(blocked, 95, true); // high score but un-appliable → hidden
    await seedMatchRow(inelig, 88, false);
    await seedMatchRow(unknown, 60, null);
    const out = await listMatches(bundle.db, 50);
    expect(out.map((j: any) => j.id)).toEqual([ok, unknown]);
  });

  it("respects the limit", async () => {
    for (let i = 0; i < 5; i++) {
      const id = await seedJob(bundle.db, { sourceId: `s${i}`, dedupKey: `kd${i}`, url: `https://x/${i}` });
      await seedMatchRow(id, 50 + i);
    }
    expect(await listMatches(bundle.db, 2)).toHaveLength(2);
  });
});

// local helper to avoid importing drizzle eq in every test
import { eq } from "drizzle-orm";
function eqId(table: any, id: number) {
  return eq(table.id, id);
}
