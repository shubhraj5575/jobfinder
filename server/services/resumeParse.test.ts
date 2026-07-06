import { describe, it, expect, beforeEach } from "vitest";
import { join } from "node:path";
import { z } from "zod";
import { createDb, type DbBundle } from "../db/index.ts";
import { MockProvider, type CompleteOpts } from "./llm/index.ts";
import { getProfile, saveProfile, ProfileSchema } from "./profile.ts";
import {
  classifyError,
  commitMergedProfile,
  extractResumeText,
  parseResumeToProfile,
  syncResumeProfile,
} from "./resumeParse.ts";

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

  it("throws a clear error when no provider is passed and none is configured", async () => {
    const KEYS = [
      "LLM_PROVIDER",
      "GEMINI_API_KEY",
      "CLAUDE_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "OPENROUTER_API_KEY",
    ];
    const savedEnv: Record<string, string | undefined> = {};
    for (const k of KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    try {
      await expect(
        syncResumeProfile(bundle.db, { dryRun: true, pdfPath: FIXTURE })
      ).rejects.toThrow(/no llm provider/i);
    } finally {
      for (const k of KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    }
  });
});

describe("parseResumeToProfile — request options & error paths", () => {
  it("asks the provider for JSON with a generous maxTokens (4096 default)", async () => {
    let seen: CompleteOpts | undefined;
    const provider = new MockProvider((_prompt, opts) => {
      seen = opts;
      return JSON.stringify(VALID_LLM_JSON);
    });
    await parseResumeToProfile("text", provider);
    expect(seen?.responseJson).toBe(true);
    expect(seen?.maxTokens).toBe(4096);
  });

  it("surfaces a ZodError when the LLM returns malformed sub-shapes", async () => {
    const provider = new MockProvider(
      JSON.stringify({ ...VALID_LLM_JSON, experiences: ["just a string, not an object"] })
    );
    await expect(parseResumeToProfile("text", provider)).rejects.toThrow(z.ZodError);
  });
});

describe("commitMergedProfile — confirm path (no re-parse)", () => {
  it("dryRun preview then confirm-with-merged = exactly ONE LLM call total; saved deep-equals previewed merged", async () => {
    const provider = new MockProvider(JSON.stringify(VALID_LLM_JSON));

    // 1. Preview (the only LLM call)
    const preview = await syncResumeProfile(bundle.db, { dryRun: true, provider, pdfPath: FIXTURE });
    expect(await getProfile(bundle.db)).toBeNull(); // nothing saved yet

    // 2. Confirm: persist the previewed merged profile verbatim — no LLM
    const { saved } = await commitMergedProfile(bundle.db, preview.merged, FIXTURE);
    expect(provider.calls).toBe(1); // still exactly one call across the whole flow

    expect(saved.profile).toEqual(preview.merged);
    expect(saved.filePath).toBe(FIXTURE);
    const row = await getProfile(bundle.db);
    expect(row?.profile).toEqual(preview.merged);
    expect(row?.filePath).toBe(FIXTURE);
  });

  it("rejects a malformed merged payload with ZodError and saves nothing", async () => {
    await expect(
      commitMergedProfile(bundle.db, { summary: 42, experiences: ["nope"] }, FIXTURE)
    ).rejects.toThrow(z.ZodError);
    expect(await getProfile(bundle.db)).toBeNull();
  });
});

describe("classifyError — route status mapping", () => {
  it("maps ZodError (LLM garbage) to a friendly 422", () => {
    let zerr: unknown;
    try {
      ProfileSchema.parse({ experiences: ["not an object"] });
    } catch (e) {
      zerr = e;
    }
    const c = classifyError(zerr);
    expect(c.status).toBe(422);
    expect(c.message).toMatch(/couldn't extract a valid profile/i);
    expect(c.message).not.toMatch(/invalid_type|issues/i); // no raw zod dump
  });

  it("maps other errors to 500 with their own message", () => {
    expect(classifyError(new Error("PDF exploded"))).toEqual({
      status: 500,
      message: "PDF exploded",
    });
    expect(classifyError("weird non-error")).toEqual({
      status: 500,
      message: "weird non-error",
    });
  });
});
