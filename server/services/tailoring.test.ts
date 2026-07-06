import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs, resumeProfile, applications, jobMatches } from "../db/schema.ts";
import { tailorJob, getLatestTailored } from "./tailoring.ts";
import { MockProvider } from "./llm/index.ts";
import { extractKeywords, coverageScore } from "./ats.ts";

const NOW = "2026-06-22T00:00:00.000Z";

// No description (P1.2 empty-description edge case: extractKeywords -> [],
// coverageScore -> 100, so the ATS gate never fires here). Tests that
// exercise the retry gate itself seed their own job with a description and
// known lexicon keywords instead.
async function seedJob(db: any): Promise<number> {
  return (await db
    .insert(jobs)
    .values({
      source: "indeed", sourceId: "j1", title: "AI Product Manager", company: "Acme",
      location: "Remote", url: "https://x/j1", description: null,
      fetchedAt: NOW, dedupKey: "k1", mergeKey: "m1",
    })
    .returning().get()).id;
}
async function seedProfile(db: any) {
  await db.insert(resumeProfile).values({ profile: { summary: "AI PM", skills: ["LLMs"] }, createdAt: NOW, updatedAt: NOW }).run();
}
function tailorResponse() {
  return JSON.stringify({
    resume: "# Tailored Resume\n- LLMs\n- Roadmapping",
    coverLetter: "Dear Acme,\nI am a great fit.",
  });
}

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("tailorJob", () => {
  it("returns null when no provider", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    expect(await tailorJob(bundle.db, id, { provider: null })).toBeNull();
  });

  it("returns null when no profile", async () => {
    const id = await seedJob(bundle.db);
    expect(await tailorJob(bundle.db, id, { provider: new MockProvider(tailorResponse()) })).toBeNull();
  });

  it("generates and stores resume + cover letter markdown", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(tailorResponse());
    const doc = await tailorJob(bundle.db, id, { provider });
    expect(doc).not.toBeNull();
    expect(doc!.resumeMarkdown).toContain("Tailored Resume");
    expect(doc!.coverLetterMarkdown).toContain("Dear Acme");
    expect(provider.calls).toBe(1);
  });

  it("empty job.description: score 100, empty matched/missing, no retry", async () => {
    const id = await seedJob(bundle.db); // description: null
    await seedProfile(bundle.db);
    const provider = new MockProvider(tailorResponse());
    const doc = await tailorJob(bundle.db, id, { provider });
    expect(provider.calls).toBe(1);
    expect(doc!.atsScore).toBe(100);
    expect(doc!.atsMatched).toEqual([]);
    expect(doc!.atsMissing).toEqual([]);
  });

  it("snapshots the match score from job_matches", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    await bundle.db.insert(jobMatches).values({
      jobId: id, matchScore: 87, jobHash: "h", profileHash: "p", provider: "mock", createdAt: NOW,
    }).run();
    const doc = await tailorJob(bundle.db, id, { provider: new MockProvider(tailorResponse()) });
    expect(doc!.matchScore).toBe(87);
  });

  it("latest-wins: getLatestTailored returns the most recent of two", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    await tailorJob(bundle.db, id, { provider: new MockProvider(JSON.stringify({ resume: "v1", coverLetter: "c1" })) });
    await tailorJob(bundle.db, id, { provider: new MockProvider(JSON.stringify({ resume: "v2", coverLetter: "c2" })) });
    expect((await getLatestTailored(bundle.db, id))!.resumeMarkdown).toBe("v2");
    const row = (await bundle.client.execute("SELECT COUNT(*) n FROM tailored_docs")).rows[0];
    expect(Number(row.n)).toBe(2);
  });

  it("links applications.tailoredDocId when the job is tracked", async () => {
    const id = await seedJob(bundle.db);
    await seedProfile(bundle.db);
    await bundle.db.insert(applications).values({ jobId: id, status: "Saved", createdAt: NOW, updatedAt: NOW }).run();
    const doc = await tailorJob(bundle.db, id, { provider: new MockProvider(tailorResponse()) });
    const app = (await bundle.db.select().from(applications).all())[0];
    expect(app.tailoredDocId).toBe(doc!.id);
  });
});

// --- P1.2: ATS-gated retry ---------------------------------------------

// Deliberately small JD with lexicon keywords (sql, tableau, python) so
// coverageScore is fully deterministic. Verified via extractKeywords():
// python/sql/tableau weight 100, analysis/data/someone weight 25.
const ATS_JD =
  "Looking for someone with strong SQL and Tableau skills, plus experience with Python for data analysis.";
const ATS_KEYWORDS = extractKeywords(ATS_JD);

const LOW_RESUME = "# Resume\nGeneral business analysis experience."; // score 7
const MID_RESUME = "# Resume\nExperienced with Python for reporting."; // score 27 (matches only "python")
const HIGH_RESUME = "# Resume\nExpert in SQL, Tableau, and Python for data analysis."; // score 93

async function seedAtsJob(db: any): Promise<number> {
  return (await db
    .insert(jobs)
    .values({
      source: "indeed", sourceId: "j2", title: "Business Analyst", company: "Acme",
      location: "Remote", url: "https://x/j2", description: ATS_JD,
      fetchedAt: NOW, dedupKey: "k2", mergeKey: "m2",
    })
    .returning().get()).id;
}

function docResponse(resume: string, coverLetter = "Dear Acme,\nI am a great fit.") {
  return JSON.stringify({ resume, coverLetter });
}

describe("tailorJob ATS gate", () => {
  it("retries once when the first doc scores below threshold, keeps the higher scorer", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    let call = 0;
    const provider = new MockProvider(() => {
      call++;
      return call === 1 ? docResponse(LOW_RESUME) : docResponse(HIGH_RESUME);
    });

    const doc = await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(2);
    expect(doc!.resumeMarkdown).toBe(HIGH_RESUME);
    const expected = coverageScore(HIGH_RESUME, ATS_KEYWORDS);
    expect(doc!.atsScore).toBe(expected.score);
    expect(doc!.atsMatched).toEqual(expected.matched);
    expect(doc!.atsMissing).toEqual(expected.missing);
  });

  it("does not retry when the first doc already scores at/above threshold", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    const provider = new MockProvider(docResponse(HIGH_RESUME));

    const doc = await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(1);
    const expected = coverageScore(HIGH_RESUME, ATS_KEYWORDS);
    expect(doc!.atsScore).toBe(expected.score);
    expect(doc!.atsMatched).toEqual(expected.matched);
    expect(doc!.atsMissing).toEqual(expected.missing);
  });

  it("keeps the first doc when the retry produces a strictly WORSE doc", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    // Attempt 1 (MID_RESUME, score 27) is below threshold so a retry fires;
    // attempt 2 (LOW_RESUME, score 7) is strictly lower and distinguishable
    // content, so this proves "first kept" rather than passing vacuously.
    let call = 0;
    const provider = new MockProvider(() => {
      call++;
      return call === 1 ? docResponse(MID_RESUME) : docResponse(LOW_RESUME);
    });

    const doc = await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(2);
    expect(doc!.resumeMarkdown).toBe(MID_RESUME);
    const expected = coverageScore(MID_RESUME, ATS_KEYWORDS);
    expect(doc!.atsScore).toBe(expected.score);
    expect(doc!.atsMatched).toEqual(expected.matched);
    expect(doc!.atsMissing).toEqual(expected.missing);
  });

  it("ties: keeps the first doc when the retry scores identically", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    // Both attempts return the identical low-scoring resume — a genuine tie.
    const provider = new MockProvider(docResponse(LOW_RESUME));

    const doc = await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(2);
    expect(doc!.resumeMarkdown).toBe(LOW_RESUME);
    const expected = coverageScore(LOW_RESUME, ATS_KEYWORDS);
    expect(doc!.atsScore).toBe(expected.score);
  });

  it("keeps attempt 1 as the floor when the retry THROWS (e.g. 429)", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    let call = 0;
    const provider = new MockProvider(() => {
      call++;
      if (call === 1) return docResponse(LOW_RESUME);
      throw new Error("429 rate limited");
    });

    const doc = await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(2); // retry was attempted
    expect(doc).not.toBeNull(); // no throw to the caller
    expect(doc!.resumeMarkdown).toBe(LOW_RESUME);
    const expected = coverageScore(LOW_RESUME, ATS_KEYWORDS);
    expect(doc!.atsScore).toBe(expected.score);
    expect(doc!.atsMatched).toEqual(expected.matched);
    expect(doc!.atsMissing).toEqual(expected.missing);
  });

  it("keeps attempt 1 as the floor when the retry returns malformed JSON", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    let call = 0;
    const provider = new MockProvider(() => {
      call++;
      return call === 1 ? docResponse(LOW_RESUME) : "not json at all {{{";
    });

    const doc = await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(2);
    expect(doc).not.toBeNull();
    expect(doc!.resumeMarkdown).toBe(LOW_RESUME);
    const expected = coverageScore(LOW_RESUME, ATS_KEYWORDS);
    expect(doc!.atsScore).toBe(expected.score);
  });

  it("includes caller-provided emphasisKeywords in the first prompt", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    let capturedPrompt = "";
    const provider = new MockProvider((prompt) => {
      capturedPrompt = prompt;
      return docResponse(HIGH_RESUME);
    });

    await tailorJob(bundle.db, id, { provider, emphasisKeywords: ["stakeholder management"] });

    expect(capturedPrompt).toContain("stakeholder management");
    expect(provider.calls).toBe(1); // high-scoring doc, no retry needed
  });

  it("retry prompt includes the missing keywords from attempt 1", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    const prompts: string[] = [];
    let call = 0;
    const provider = new MockProvider((prompt) => {
      call++;
      prompts.push(prompt);
      return call === 1 ? docResponse(LOW_RESUME) : docResponse(HIGH_RESUME);
    });

    await tailorJob(bundle.db, id, { provider });

    expect(provider.calls).toBe(2);
    const missingFromAttempt1 = coverageScore(LOW_RESUME, ATS_KEYWORDS).missing;
    for (const term of missingFromAttempt1) {
      expect(prompts[1]).toContain(term);
    }
  });

  it("merges caller emphasisKeywords with attempt-1 missing keywords in the retry prompt", async () => {
    const id = await seedAtsJob(bundle.db);
    await seedProfile(bundle.db);
    const prompts: string[] = [];
    let call = 0;
    const provider = new MockProvider((prompt) => {
      call++;
      prompts.push(prompt);
      return call === 1 ? docResponse(LOW_RESUME) : docResponse(HIGH_RESUME);
    });

    await tailorJob(bundle.db, id, {
      provider,
      emphasisKeywords: ["stakeholder management"],
    });

    expect(provider.calls).toBe(2);
    expect(prompts[1]).toContain("stakeholder management");
    const missingFromAttempt1 = coverageScore(LOW_RESUME, ATS_KEYWORDS).missing;
    for (const term of missingFromAttempt1) {
      expect(prompts[1]).toContain(term);
    }
  });

  describe("ATS_RETRY_MIN env override", () => {
    let saved: string | undefined;
    beforeEach(() => {
      saved = process.env.ATS_RETRY_MIN;
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.ATS_RETRY_MIN;
      else process.env.ATS_RETRY_MIN = saved;
    });

    it("a lower threshold avoids a retry that would otherwise fire", async () => {
      process.env.ATS_RETRY_MIN = "1"; // LOW_RESUME's score (7) clears this
      const id = await seedAtsJob(bundle.db);
      await seedProfile(bundle.db);
      const provider = new MockProvider(docResponse(LOW_RESUME));

      const doc = await tailorJob(bundle.db, id, { provider });

      expect(provider.calls).toBe(1);
      expect(doc!.resumeMarkdown).toBe(LOW_RESUME);
    });

    it("a higher threshold forces a retry that would not otherwise fire", async () => {
      process.env.ATS_RETRY_MIN = "95"; // HIGH_RESUME's score (93) fails this
      const id = await seedAtsJob(bundle.db);
      await seedProfile(bundle.db);
      const provider = new MockProvider(docResponse(HIGH_RESUME));

      const doc = await tailorJob(bundle.db, id, { provider });

      expect(provider.calls).toBe(2);
      expect(doc!.resumeMarkdown).toBe(HIGH_RESUME); // retry ties (same resume), first kept
    });
  });
});
