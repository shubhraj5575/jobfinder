import { describe, it, expect, beforeEach } from "vitest";
import { join } from "node:path";
import { createDb, type DbBundle } from "../db/index.ts";
import { MockProvider } from "./llm/index.ts";
import { getProfile, saveProfile } from "./profile.ts";
import { extractResumeText, parseResumeToProfile, syncResumeProfile } from "./resumeParse.ts";

const FIXTURE = join(import.meta.dirname, "__fixtures__", "sample-resume.pdf");

const VALID_LLM_JSON = {
  summary: "Business Analyst with strong SQL and Excel skills.",
  targetRoles: ["Business Analyst"],
  targetArchetypes: ["business_data_analyst"],
  skills: ["SQL", "Excel"],
  experiences: [{ company: "Acme", title: "BA", achievements: ["Built dashboards"] }],
  education: [{ school: "State U", degree: "B.Com" }],
};

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("extractResumeText", () => {
  it("extracts non-empty normalized text from the fixture PDF", async () => {
    const text = await extractResumeText(FIXTURE);
    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain("Jane Sample Doe");
    expect(text).toContain("Business Analyst");
    expect(text).toContain("SQL");
  });

  it("throws a clear error for a nonexistent path", async () => {
    await expect(extractResumeText("/no/such/file.pdf")).rejects.toThrow(/couldn't read/i);
  });
});

describe("parseResumeToProfile", () => {
  it("parses valid JSON into a validated Profile", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const profile = await parseResumeToProfile("some resume text", provider);
    expect(profile.summary).toBe(VALID_LLM_JSON.summary);
    expect(profile.skills).toEqual(["SQL", "Excel"]);
    expect(profile.targetArchetypes).toEqual(["business_data_analyst"]);
    expect(profile.experiences[0].company).toBe("Acme");
    expect(provider.calls).toBe(1);
  });

  it("tolerates a fenced ```json response", async () => {
    const provider = new MockProvider("Here you go:\n```json\n" + JSON.stringify(VALID_LLM_JSON) + "\n```");
    const profile = await parseResumeToProfile("text", provider);
    expect(profile.summary).toBe(VALID_LLM_JSON.summary);
  });

  it("tolerates surrounding prose without fences", async () => {
    const provider = new MockProvider("Sure, here's the JSON: " + JSON.stringify(VALID_LLM_JSON) + " Hope that helps!");
    const profile = await parseResumeToProfile("text", provider);
    expect(profile.skills).toEqual(["SQL", "Excel"]);
  });

  it("filters out an invalid archetype rather than failing the whole parse", async () => {
    const dirty = { ...VALID_LLM_JSON, targetArchetypes: ["business_data_analyst", "not_a_real_archetype"] };
    const provider = new MockProvider(JSON.stringify(dirty));
    const profile = await parseResumeToProfile("text", provider);
    expect(profile.targetArchetypes).toEqual(["business_data_analyst"]);
  });

  it("drops ALL archetypes if none are valid, without throwing", async () => {
    const dirty = { ...VALID_LLM_JSON, targetArchetypes: ["bogus_one", "bogus_two"] };
    const provider = new MockProvider(JSON.stringify(dirty));
    const profile = await parseResumeToProfile("text", provider);
    expect(profile.targetArchetypes).toEqual([]);
  });

  it("fills defaults when optional fields are missing (partial LLM output)", async () => {
    const provider = new MockProvider(JSON.stringify({ summary: "Minimal summary" }));
    const profile = await parseResumeToProfile("text", provider);
    expect(profile.summary).toBe("Minimal summary");
    expect(profile.skills).toEqual([]);
    expect(profile.targetRoles).toEqual([]);
    expect(profile.targetArchetypes).toEqual([]);
    expect(profile.experiences).toEqual([]);
    expect(profile.education).toEqual([]);
    // preferences always default, never touched by the LLM
    expect(profile.preferences.remoteOk).toBe(true);
  });
});

describe("syncResumeProfile — merge rules", () => {
  it("dryRun does not write to the DB", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const result = await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });
    expect(result.parsed.summary).toBe(VALID_LLM_JSON.summary);
    expect(await getProfile(bundle.db)).toBeNull(); // unchanged: still nothing saved
    expect(result.saved).toBeUndefined();
  });

  it("adopts parsed targetRoles/targetArchetypes when there is no existing profile", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const result = await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });
    expect(result.merged.targetRoles).toEqual(["Business Analyst"]);
    expect(result.merged.targetArchetypes).toEqual(["business_data_analyst"]);
    expect(result.current).toBeNull();
  });

  it("keeps existing non-empty targetRoles/targetArchetypes instead of the parsed ones", async () => {
    await saveProfile(bundle.db, {
      summary: "old summary",
      targetRoles: ["Product Manager"],
      targetArchetypes: ["pm_apm"],
      skills: ["old skill"],
      experiences: [],
      education: [],
      preferences: { geo: ["Remote"], remoteOk: false, workAuth: "Indian citizen" },
    });
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const result = await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });

    // roles/archetypes preserved from the existing profile (non-empty)
    expect(result.merged.targetRoles).toEqual(["Product Manager"]);
    expect(result.merged.targetArchetypes).toEqual(["pm_apm"]);
    // resume-derived fields still come from the parse
    expect(result.merged.summary).toBe(VALID_LLM_JSON.summary);
    expect(result.merged.skills).toEqual(["SQL", "Excel"]);
  });

  it("never takes preferences from the LLM — keeps existing preferences verbatim", async () => {
    await saveProfile(bundle.db, {
      summary: "old",
      targetRoles: [],
      targetArchetypes: [],
      skills: [],
      experiences: [],
      education: [],
      preferences: { geo: ["Germany"], remoteOk: false, workAuth: "EU citizen", noticePeriodDays: 60 },
    });
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const result = await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });

    expect(result.merged.preferences).toEqual({
      geo: ["Germany"],
      remoteOk: false,
      workAuth: "EU citizen",
      noticePeriodDays: 60,
    });
  });

  it("uses schema-default preferences when there is no existing profile", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const result = await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });
    expect(result.merged.preferences.geo).toEqual(["India", "Remote"]);
    expect(result.merged.preferences.remoteOk).toBe(true);
  });

  it("when dryRun is false, saves the merged profile and links the pdfPath as filePath", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    const result = await syncResumeProfile(bundle.db, { dryRun: false, provider, pdfPath: FIXTURE });
    expect(result.saved).toBeDefined();
    expect(result.saved!.filePath).toBe(FIXTURE);

    const row = await getProfile(bundle.db);
    expect(row?.profile.summary).toBe(VALID_LLM_JSON.summary);
    expect(row?.filePath).toBe(FIXTURE);
  });

  it("makes exactly one LLM call per sync", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));
    await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });
    expect(provider.calls).toBe(1);
  });
});
