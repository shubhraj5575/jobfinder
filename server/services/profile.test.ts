import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { saveProfile, getProfile, ProfileSchema } from "./profile.ts";

const VALID = {
  summary: "AI Product Manager with 5y experience",
  targetRoles: ["AI Product Manager", "Product Manager"],
  targetArchetypes: ["ai_pm", "pm_apm"],
  skills: ["LLMs", "Roadmapping", "SQL"],
  experiences: [
    { company: "Acme", title: "PM", achievements: ["Shipped X", "Grew Y 30%"] },
  ],
  education: [{ school: "IIT", degree: "B.Tech" }],
  preferences: { geo: ["India", "Remote"], remoteOk: true, noticePeriodDays: 30 },
};

let bundle: DbBundle;
beforeEach(() => {
  bundle = createDb(":memory:");
});

describe("profile service", () => {
  it("saves and reads back a valid profile (single row)", () => {
    const saved = saveProfile(bundle.db, VALID);
    expect(saved.profile.summary).toBe(VALID.summary);
    const got = getProfile(bundle.db);
    expect(got?.profile.targetArchetypes).toEqual(["ai_pm", "pm_apm"]);
    expect(got?.profile.skills).toContain("LLMs");
  });

  it("getProfile returns null before any save", () => {
    expect(getProfile(bundle.db)).toBeNull();
  });

  it("saving twice updates the same row (no duplicate)", () => {
    saveProfile(bundle.db, VALID);
    saveProfile(bundle.db, { ...VALID, summary: "updated" });
    // exactly one row
    const rows = bundle.sqlite.prepare("SELECT COUNT(*) n FROM resume_profile").get() as { n: number };
    expect(rows.n).toBe(1);
    expect(getProfile(bundle.db)?.profile.summary).toBe("updated");
  });

  it("rejects an invalid archetype", () => {
    expect(() => saveProfile(bundle.db, { ...VALID, targetArchetypes: ["not_a_real_one"] })).toThrow();
  });

  it("applies defaults for omitted optional fields", () => {
    const parsed = ProfileSchema.parse({ summary: "minimal" });
    expect(parsed.targetRoles).toEqual([]);
    expect(parsed.skills).toEqual([]);
  });
});
