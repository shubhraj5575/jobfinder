import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";
import { ensureDefaultSavedSearches } from "./defaults.ts";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

/** The presets older builds seeded (pre role-narrowing). */
async function seedLegacyTrio() {
  for (const name of ["🎯 Product Manager · Remote", "🤖 AI PM · Remote", "📊 Business Analyst · Remote"]) {
    await bundle.db
      .insert(savedSearches)
      .values({ name, query: { q: "x", remote: "true" }, createdAt: "t" })
      .run();
  }
}

describe("ensureDefaultSavedSearches", () => {
  it("seeds the three narrowed role presets into an empty table", async () => {
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(3);

    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect((r.query as any).remote).toBe("true"); // every preset is remote-focused
    }
    const queries = rows.map((r) => (r.query as any).q);
    expect(queries).toContain("business analyst");
    expect(queries).toContain("data analyst");
    expect(queries).toContain("product analyst");
  });

  it("replaces the exact untouched legacy trio with the narrowed presets", async () => {
    await seedLegacyTrio();
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(3);

    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => (r.query as any).q)).toContain("data analyst");
    expect(rows.map((r) => r.name)).not.toContain("🎯 Product Manager · Remote");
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
    expect(await bundle.db.select().from(savedSearches).all()).toHaveLength(3);
  });
});
