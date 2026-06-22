import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs, resumeProfile, applications, jobMatches } from "../db/schema.ts";
import { tailorJob, getLatestTailored } from "./tailoring.ts";
import { MockProvider } from "./llm/index.ts";

const NOW = "2026-06-22T00:00:00.000Z";

function seedJob(db: any): number {
  return db
    .insert(jobs)
    .values({
      source: "indeed", sourceId: "j1", title: "AI Product Manager", company: "Acme",
      location: "Remote", url: "https://x/j1", description: "Own the AI roadmap.",
      fetchedAt: NOW, dedupKey: "k1", mergeKey: "m1",
    })
    .returning().get().id;
}
function seedProfile(db: any) {
  db.insert(resumeProfile).values({ profile: { summary: "AI PM", skills: ["LLMs"] }, createdAt: NOW, updatedAt: NOW }).run();
}
function tailorResponse() {
  return JSON.stringify({
    resume: "# Tailored Resume\n- LLMs\n- Roadmapping",
    coverLetter: "Dear Acme,\nI am a great fit.",
  });
}

let bundle: DbBundle;
beforeEach(() => {
  bundle = createDb(":memory:");
});

describe("tailorJob", () => {
  it("returns null when no provider", async () => {
    const id = seedJob(bundle.db);
    seedProfile(bundle.db);
    expect(await tailorJob(bundle.db, id, { provider: null })).toBeNull();
  });

  it("returns null when no profile", async () => {
    const id = seedJob(bundle.db);
    expect(await tailorJob(bundle.db, id, { provider: new MockProvider(tailorResponse()) })).toBeNull();
  });

  it("generates and stores resume + cover letter markdown", async () => {
    const id = seedJob(bundle.db);
    seedProfile(bundle.db);
    const provider = new MockProvider(tailorResponse());
    const doc = await tailorJob(bundle.db, id, { provider });
    expect(doc).not.toBeNull();
    expect(doc!.resumeMarkdown).toContain("Tailored Resume");
    expect(doc!.coverLetterMarkdown).toContain("Dear Acme");
    expect(provider.calls).toBe(1);
  });

  it("snapshots the match score from job_matches", async () => {
    const id = seedJob(bundle.db);
    seedProfile(bundle.db);
    bundle.db.insert(jobMatches).values({
      jobId: id, matchScore: 87, jobHash: "h", profileHash: "p", provider: "mock", createdAt: NOW,
    }).run();
    const doc = await tailorJob(bundle.db, id, { provider: new MockProvider(tailorResponse()) });
    expect(doc!.matchScore).toBe(87);
  });

  it("latest-wins: getLatestTailored returns the most recent of two", async () => {
    const id = seedJob(bundle.db);
    seedProfile(bundle.db);
    await tailorJob(bundle.db, id, { provider: new MockProvider(JSON.stringify({ resume: "v1", coverLetter: "c1" })) });
    await tailorJob(bundle.db, id, { provider: new MockProvider(JSON.stringify({ resume: "v2", coverLetter: "c2" })) });
    expect(getLatestTailored(bundle.db, id)!.resumeMarkdown).toBe("v2");
    expect(bundle.sqlite.prepare("SELECT COUNT(*) n FROM tailored_docs").get()).toMatchObject({ n: 2 });
  });

  it("links applications.tailoredDocId when the job is tracked", async () => {
    const id = seedJob(bundle.db);
    seedProfile(bundle.db);
    bundle.db.insert(applications).values({ jobId: id, status: "Saved", createdAt: NOW, updatedAt: NOW }).run();
    const doc = await tailorJob(bundle.db, id, { provider: new MockProvider(tailorResponse()) });
    const app = bundle.db.select().from(applications).all()[0];
    expect(app.tailoredDocId).toBe(doc!.id);
  });
});
