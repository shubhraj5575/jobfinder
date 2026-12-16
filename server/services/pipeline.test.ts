import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, type DbBundle } from "../db/index.ts";
import {
  jobs,
  jobMatches,
  applications,
  applicationEvents,
  statusHistory,
  tailoredDocs,
  resumeProfile,
} from "../db/schema.ts";
import {
  selectCandidates,
  rolePatternsFrom,
  ROLE_SYNONYMS,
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
      title: "Business Analyst",
      company: "Acme",
      location: "Remote",
      remote: true,
      url: `https://x/${Math.random()}`,
      description: "Entry-level analyst role",
      postedAt: NOW,
      fetchedAt: NOW,
      dedupKey: `k${Math.random()}`,
      eligibility: "pass",
      ...over,
    })
    .returning()
    .get();
  return row.id;
}

async function seedProfile(profile: Record<string, unknown> = { summary: "BA fresher" }) {
  await bundle.db
    .insert(resumeProfile)
    .values({ profile, createdAt: NOW, updatedAt: NOW })
    .run();
}

async function seedMatch(jobId: number, score = 70, eligible: boolean | null = null) {
  await bundle.db
    .insert(jobMatches)
    .values({
      jobId,
      matchScore: score,
      jobHash: "stale",
      profileHash: "stale",
      provider: "mock",
      createdAt: NOW,
      eligible,
    })
    .run();
}

function scoreResponse(score: number, eligible: boolean | null = true) {
  return JSON.stringify({
    score,
    archetype: "business_data_analyst",
    rationale: "fit",
    dimensions: {},
    ...(eligible === null ? {} : { eligibility: { eligible, flags: eligible ? [] : ["US citizens only"] } }),
  });
}

/** Answers the scoring prompt with a score and the tailoring prompt with docs. */
function autoProvider(score: number, eligible: boolean | null = true) {
  return new MockProvider((prompt) =>
    prompt.includes("resume writer")
      ? JSON.stringify({ resume: "# Tailored", coverLetter: "Dear team" })
      : scoreResponse(score, eligible)
  );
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
    title: "Data Analyst",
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
    description: "Analyze product data",
    postedAt: NOW,
    ...over,
  };
}

describe("rolePatternsFrom", () => {
  it("includes the profile's targetRoles (deduped) and falls back to TARGET_ROLES", () => {
    const fromProfile = rolePatternsFrom(["QA Engineer", "QA Engineer"]);
    expect(fromProfile.filter((p) => p === "qa engineer")).toEqual(["qa engineer"]);
    expect(rolePatternsFrom([])).toContain("business analyst");
    expect(rolePatternsFrom(undefined)).toContain("data analyst");
  });

  it("always unions in the analyst-family synonyms", () => {
    for (const patterns of [rolePatternsFrom(), rolePatternsFrom(["QA Engineer"])]) {
      expect(patterns).toContain("reporting analyst");
      expect(patterns).toContain("bi analyst");
      expect(patterns).toContain("product owner");
    }
    // Bare "analyst" would net finance/security/legal analysts — kept out.
    expect(ROLE_SYNONYMS).not.toContain("analyst");
    expect(rolePatternsFrom()).not.toContain("analyst");
  });

  it("includes the widened adjacent-role families (v7)", () => {
    for (const syn of [
      "product manager",
      "program analyst",
      "strategy analyst",
      "consulting analyst",
      "associate consultant",
      "business operations",
      "bizops",
      "operations associate",
      "management trainee",
      "growth analyst",
    ]) {
      expect(ROLE_SYNONYMS).toContain(syn);
      expect(rolePatternsFrom()).toContain(syn);
    }
  });
});

describe("selectCandidates", () => {
  it("keeps remote (or India) jobs whose title matches a target role", async () => {
    const ba = await seedJob({ title: "Junior Business Analyst" });
    const da = await seedJob({ title: "Business Data Analyst" });
    // Onsite outside India → out (location "Remote" is the seed default).
    await seedJob({ title: "Business Analyst", remote: false, location: "Austin, TX" });
    await seedJob({ title: "Frontend Engineer" }); // wrong role → out

    const res = await selectCandidates(bundle, 10);
    expect(res.candidates).toBe(2);
    expect(new Set(res.ids)).toEqual(new Set([ba, da]));
  });

  it("selects onsite India jobs but not onsite Indianapolis lookalikes", async () => {
    const blr = await seedJob({
      title: "Data Analyst",
      remote: false,
      location: "Bengaluru, India",
    });
    const remote = await seedJob({ title: "Data Analyst" }); // remote still in
    await seedJob({ title: "Data Analyst", remote: false, location: "Indianapolis, IN" });
    await seedJob({ title: "Data Analyst", remote: false, location: "Indiana, USA" });
    await seedJob({ title: "Chef", remote: false, location: "Mumbai" }); // India, wrong role

    const res = await selectCandidates(bundle, 10);
    expect(new Set(res.ids)).toEqual(new Set([blr, remote]));
    expect(res.candidates).toBe(2);
  });

  it("selects the widened synonym titles (growth analyst, associate consultant)", async () => {
    const growth = await seedJob({ title: "Growth Analyst" });
    const consultant = await seedJob({
      title: "Associate Consultant",
      remote: false,
      location: "Gurgaon",
    });
    await seedJob({ title: "Frontend Engineer" }); // outside the family → out

    const res = await selectCandidates(bundle, 10);
    expect(new Set(res.ids)).toEqual(new Set([growth, consultant]));
    expect(res.candidates).toBe(2);
  });

  it("excludes eligibility-blocked jobs and reports them as screenedOut", async () => {
    const ok = await seedJob({ title: "Business Analyst" });
    await seedJob({
      title: "Business Analyst",
      eligibility: "blocked",
      eligibilityReason: "US citizens only",
    });

    const res = await selectCandidates(bundle, 10);
    expect(res.ids).toEqual([ok]);
    expect(res.candidates).toBe(1);
    expect(res.screenedOut).toBe(1);
  });

  it("lazily screens rows with NULL eligibility and persists the verdict", async () => {
    const open = await seedJob({ title: "Business Analyst", eligibility: null });
    const closed = await seedJob({
      title: "Business Analyst",
      eligibility: null,
      description: "Must be a U.S. citizen.",
    });

    const res = await selectCandidates(bundle, 10);
    expect(res.ids).toEqual([open]);
    expect(res.screenedOut).toBe(1);

    const rows = await bundle.db.select().from(jobs).all();
    expect(rows.find((r) => r.id === open)?.eligibility).toBe("pass");
    expect(rows.find((r) => r.id === closed)?.eligibility).toBe("blocked");
  });

  it("uses caller-supplied role patterns (profile-driven)", async () => {
    const qa = await seedJob({ title: "QA Engineer" });
    await seedJob({ title: "Business Analyst" });

    const res = await selectCandidates(bundle, 10, ["qa engineer"]);
    expect(res.ids).toEqual([qa]);
  });

  it("selects synonym-only titles via the default analyst-family net", async () => {
    const reporting = await seedJob({ title: "Reporting Analyst" });
    const bi = await seedJob({ title: "BI Analyst - Fresher" });
    await seedJob({ title: "Frontend Engineer" }); // outside the family → out
    await seedJob({ title: "Security Analyst" }); // bare-"analyst" trap → out

    const res = await selectCandidates(bundle, 10);
    expect(new Set(res.ids)).toEqual(new Set([reporting, bi]));
    expect(res.candidates).toBe(2);
  });

  it("puts unscored jobs before already-scored ones and respects the limit", async () => {
    const scored = await seedJob({ postedAt: "2026-07-01T00:00:00.000Z" });
    await seedMatch(scored);
    const fresh = await seedJob({ title: "Data Analyst", postedAt: "2026-06-20T00:00:00.000Z" });

    const all = await selectCandidates(bundle, 10);
    expect(all.ids[0]).toBe(fresh); // unscored first despite being older

    const limited = await selectCandidates(bundle, 1);
    expect(limited.ids).toEqual([fresh]);
    expect(limited.candidates).toBe(2); // total pool still reported
  });
});

describe("runPipeline — refresh + score", () => {
  it("refreshes, screens, scores role-matching jobs, and lands on done", async () => {
    await seedProfile();
    const provider = autoProvider(85);
    const connector = fakeConnector([
      normalized({ title: "Data Analyst" }),
      normalized({ title: "Business Analyst", company: "Initech" }),
      normalized({ title: "Chef", company: "Bistro" }), // ingested but never scored
      normalized({
        title: "Business Analyst",
        company: "USGov",
        description: "US citizens only.", // screened out before the LLM
      }),
    ]);

    const status = await runPipeline(bundle, { connectors: [connector], provider });

    expect(status.stage).toBe("done");
    expect(status.running).toBe(false);
    expect(status.refresh?.totalUpserted).toBe(4);
    expect(status.candidates).toBe(2);
    expect(status.screenedOut).toBe(1);
    expect(status.scored).toBe(2);
    expect(status.error).toBeNull();
    expect(await bundle.db.select().from(jobMatches).all()).toHaveLength(2);
  });

  it("skips fetching when refresh:false and scores what is already in the DB", async () => {
    await seedProfile();
    await seedJob();
    const provider = autoProvider(70);

    const status = await runPipeline(bundle, { refresh: false, provider });

    expect(status.refresh).toBeNull();
    expect(status.scored).toBe(1);
    expect(status.stage).toBe("done");
  });

  it("profile targetRoles extend (not replace) the analyst-family net", async () => {
    await seedProfile({ summary: "x", targetRoles: ["QA Engineer"] });
    const qa = await seedJob({ title: "QA Engineer" }); // in via profile
    const ba = await seedJob({ title: "Business Analyst" }); // in via synonyms
    await seedJob({ title: "Frontend Engineer" }); // in neither → skipped
    const provider = autoProvider(80);

    const status = await runPipeline(bundle, { refresh: false, provider, auto: false });

    expect(status.scored).toBe(2);
    const matched = (await bundle.db.select().from(jobMatches).all()).map((m) => m.jobId);
    expect(new Set(matched)).toEqual(new Set([qa, ba]));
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
    const provider = autoProvider(50);

    const status = await runPipeline(bundle, { connectors: [connector], provider });

    expect(status.stage).toBe("done");
    expect(status.scored).toBe(0);
    expect(status.warning).toMatch(/profile/i);
    expect(provider.calls).toBe(0);
  });

  it("rejects a second run while one is active, then allows the next run", async () => {
    await seedProfile();
    const provider = autoProvider(60);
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
    const provider = autoProvider(90);
    const slow = fakeConnector([normalized()], { delayMs: 40 });

    const run = runPipeline(bundle, { connectors: [slow], provider });
    const mid = getPipelineStatus();
    expect(mid.running).toBe(true);
    expect(["refresh", "score", "queue", "tailor"]).toContain(mid.stage);

    await run;
    const after = getPipelineStatus();
    expect(after.running).toBe(false);
    expect(after.stage).toBe("done");
    expect(after.scored).toBe(1);
  });
});

describe("runPipeline — auto-queue + auto-tailor", () => {
  it("queues eligible high-scorers onto the board with an Apply deadline event", async () => {
    await seedProfile();
    const deadline = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const hi = await seedJob({
      title: "Business Analyst",
      deadline,
      deadlineSource: "regex",
    });
    await seedJob({ title: "Data Analyst" }); // will score below threshold? no — same provider
    const provider = autoProvider(85);

    const status = await runPipeline(bundle, { refresh: false, provider });

    expect(status.queued).toBe(2);
    const apps = await bundle.db.select().from(applications).all();
    expect(apps).toHaveLength(2);
    const app = apps.find((a) => a.jobId === hi)!;
    expect(app.status).toBe("Saved");
    expect(app.notes).toMatch(/auto-queued/i);
    expect(app.nextEventTitle).toBe("Apply");
    expect(app.nextEventAt).toBe(deadline);

    const events = await bundle.db
      .select()
      .from(applicationEvents)
      .where(eq(applicationEvents.applicationId, app.id))
      .all();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "apply_deadline",
      source: "pipeline",
      at: deadline,
    });

    const history = await bundle.db
      .select()
      .from(statusHistory)
      .where(eq(statusHistory.applicationId, app.id))
      .all();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      fromStatus: null,
      toStatus: "Saved",
      source: "pipeline",
    });
  });

  it("does not queue low scores or LLM-ineligible matches", async () => {
    await seedProfile();
    await seedJob({ title: "Business Analyst" });
    const low = await runPipeline(bundle, { refresh: false, provider: autoProvider(40) });
    expect(low.queued).toBe(0);

    _resetPipelineForTests();
    const inelig = await runPipeline(bundle, {
      refresh: false,
      provider: autoProvider(95, false), // high score but flagged ineligible
    });
    expect(inelig.queued).toBe(0);
    expect(await bundle.db.select().from(applications).all()).toHaveLength(0);
  });

  it("never duplicates or overwrites an existing application", async () => {
    await seedProfile();
    const id = await seedJob({ title: "Business Analyst" });
    await bundle.db
      .insert(applications)
      .values({ jobId: id, status: "Applied", notes: "mine", createdAt: NOW, updatedAt: NOW })
      .run();

    const status = await runPipeline(bundle, { refresh: false, provider: autoProvider(90) });

    expect(status.queued).toBe(0);
    const apps = await bundle.db.select().from(applications).all();
    expect(apps).toHaveLength(1);
    expect(apps[0].status).toBe("Applied");
    expect(apps[0].notes).toBe("mine");
  });

  it("auto-tailors qualifying jobs (linked to the queued application) up to the cap", async () => {
    await seedProfile();
    for (let i = 0; i < 3; i++) await seedJob({ title: `Business Analyst ${i}` });
    const provider = autoProvider(88);

    const status = await runPipeline(bundle, { refresh: false, provider, tailorMax: 2 });

    expect(status.toTailor).toBe(2);
    expect(status.tailored).toBe(2);
    const docs = await bundle.db.select().from(tailoredDocs).all();
    expect(docs).toHaveLength(2);
    expect(docs[0].resumeMarkdown).toContain("Tailored");
    // Queued application rows got linked to their tailored doc.
    const apps = await bundle.db.select().from(applications).all();
    const linked = apps.filter((a) => a.tailoredDocId != null);
    expect(linked).toHaveLength(2);
  });

  it("does not re-tailor jobs that already have docs (cache = no repeat LLM spend)", async () => {
    await seedProfile();
    await seedJob({ title: "Business Analyst" });
    const p1 = autoProvider(90);
    await runPipeline(bundle, { refresh: false, provider: p1 });
    expect((await bundle.db.select().from(tailoredDocs).all())).toHaveLength(1);

    _resetPipelineForTests();
    const p2 = autoProvider(90);
    const second = await runPipeline(bundle, { refresh: false, provider: p2 });

    expect(second.toTailor).toBe(0);
    expect(second.tailored).toBe(0);
    expect(await bundle.db.select().from(tailoredDocs).all()).toHaveLength(1);
  });

  it("auto:false skips queueing and tailoring entirely", async () => {
    await seedProfile();
    await seedJob({ title: "Business Analyst" });

    const status = await runPipeline(bundle, { refresh: false, provider: autoProvider(95), auto: false });

    expect(status.scored).toBe(1);
    expect(status.queued).toBe(0);
    expect(await bundle.db.select().from(applications).all()).toHaveLength(0);
    expect(await bundle.db.select().from(tailoredDocs).all()).toHaveLength(0);
  });

  it("queues from cached matches even when scoring is skipped (no provider)", async () => {
    const id = await seedJob({ title: "Business Analyst" });
    await seedMatch(id, 84, true);

    const status = await runPipeline(bundle, { refresh: false, provider: null });

    expect(status.warning).toMatch(/provider/i);
    expect(status.queued).toBe(1);
    expect((await bundle.db.select().from(applications).all())[0].jobId).toBe(id);
  });
});
