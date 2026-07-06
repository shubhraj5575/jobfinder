import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";
import { ensureDefaultSavedSearches } from "./defaults.ts";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

/** The presets older builds seeded (pre role-narrowing, gen-1). */
async function seedLegacyTrio() {
  for (const name of ["🎯 Product Manager · Remote", "🤖 AI PM · Remote", "📊 Business Analyst · Remote"]) {
    await bundle.db
      .insert(savedSearches)
      .values({ name, query: { q: "x", remote: "true" }, createdAt: "t" })
      .run();
  }
}

/** The remote-only trio the previous build seeded (pre India seeds, gen-2). */
async function seedRemoteTrio() {
  for (const name of [
    "📊 Business Analyst · Remote",
    "📈 Data Analyst · Remote",
    "🧭 Product Analyst · Remote",
  ]) {
    await bundle.db
      .insert(savedSearches)
      .values({ name, query: { q: "x", remote: "true" }, createdAt: "t" })
      .run();
  }
}

describe("ensureDefaultSavedSearches", () => {
  it("seeds the remote + India role presets into an empty table", async () => {
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(6);

    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(6);
    const remotePresets = rows.filter((r) => (r.query as any).remote === "true");
    const indiaPresets = rows.filter((r) => (r.query as any).location === "India");
    expect(remotePresets).toHaveLength(3);
    expect(indiaPresets).toHaveLength(3);
    for (const group of [remotePresets, indiaPresets]) {
      const queries = group.map((r) => (r.query as any).q);
      expect(queries).toContain("business analyst");
      expect(queries).toContain("data analyst");
      expect(queries).toContain("product analyst");
    }
  });

  it("replaces the exact untouched legacy trio with the current presets", async () => {
    await seedLegacyTrio();
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(6);

    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => (r.query as any).q)).toContain("data analyst");
    expect(rows.map((r) => r.name)).not.toContain("🎯 Product Manager · Remote");
  });

  it("upgrades an untouched remote-trio install to include the India presets", async () => {
    await seedRemoteTrio();
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(6);

    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(6);
    const india = rows.filter((r) => (r.query as any).location === "India");
    expect(india).toHaveLength(3);
    expect(india.map((r) => r.name)).toContain("📊 Business Analyst · India");
  });

  it("leaves a remote trio the user has added to untouched (4 rows = theirs)", async () => {
    await seedRemoteTrio();
    await bundle.db
      .insert(savedSearches)
      .values({ name: "mine", query: { q: "designer" }, createdAt: "t" })
      .run();

    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(0);
    expect(await bundle.db.select().from(savedSearches).all()).toHaveLength(4);
  });

  it("never touches a table the user has shaped", async () => {
    await bundle.db
      .insert(savedSearches)
      .values({ name: "mine", query: { q: "designer" }, createdAt: "t" })
      .run();

    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(0);
    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("mine");
  });

  it("keeps a lone legacy-named row the user chose to keep (partial trio = theirs)", async () => {
    await bundle.db
      .insert(savedSearches)
      .values({ name: "📊 Business Analyst · Remote", query: { q: "business analyst" }, createdAt: "t" })
      .run();

    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(0);
    expect(await bundle.db.select().from(savedSearches).all()).toHaveLength(1);
  });

  it("is idempotent across restarts (second call adds nothing)", async () => {
    await ensureDefaultSavedSearches(bundle.db);
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(0);
    expect(await bundle.db.select().from(savedSearches).all()).toHaveLength(6);
  });
});
