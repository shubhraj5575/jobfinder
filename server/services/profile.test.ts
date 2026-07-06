import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { saveProfile, getProfile, ProfileSchema, ARCHETYPES } from "./profile.ts";
import { ARCHETYPES as CLIENT_ARCHETYPES } from "../../client/src/types.ts";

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
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("profile service", () => {
  it("saves and reads back a valid profile (single row)", async () => {
    const saved = await saveProfile(bundle.db, VALID);
    expect(saved.profile.summary).toBe(VALID.summary);
    const got = await getProfile(bundle.db);
    expect(got?.profile.targetArchetypes).toEqual(["ai_pm", "pm_apm"]);
    expect(got?.profile.skills).toContain("LLMs");
  });

  it("getProfile returns null before any save", async () => {
    expect(await getProfile(bundle.db)).toBeNull();
  });

  it("saving twice updates the same row (no duplicate)", async () => {
    await saveProfile(bundle.db, VALID);
    await saveProfile(bundle.db, { ...VALID, summary: "updated" });
    // exactly one row
    const rows = (await bundle.client.execute("SELECT COUNT(*) n FROM resume_profile")).rows[0];
    expect(Number(rows.n)).toBe(1);
    expect((await getProfile(bundle.db))?.profile.summary).toBe("updated");
  });

  it("rejects an invalid archetype", async () => {
    await expect(saveProfile(bundle.db, { ...VALID, targetArchetypes: ["not_a_real_one"] })).rejects.toThrow();
  });

  it("accepts the strategy_consulting and bizops_operations archetypes", async () => {
    const saved = await saveProfile(bundle.db, {
      ...VALID,
      targetArchetypes: ["strategy_consulting", "bizops_operations"],
    });
    expect(saved.profile.targetArchetypes).toEqual(["strategy_consulting", "bizops_operations"]);
    const got = await getProfile(bundle.db);
    expect(got?.profile.targetArchetypes).toEqual(["strategy_consulting", "bizops_operations"]);
  });

  it("applies defaults for omitted optional fields", () => {
    const parsed = ProfileSchema.parse({ summary: "minimal" });
    expect(parsed.targetRoles).toEqual([]);
    expect(parsed.skills).toEqual([]);
  });
});

describe("archetype client/server mirror", () => {
  it("client ARCHETYPES exactly mirrors the server list (keep both in sync)", () => {
    expect([...CLIENT_ARCHETYPES]).toEqual([...ARCHETYPES]);
  });
});
