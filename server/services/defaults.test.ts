import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";
import { ensureDefaultSavedSearches } from "./defaults.ts";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("ensureDefaultSavedSearches", () => {
  it("seeds the three remote role presets into an empty table", async () => {
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(3);

    const rows = await bundle.db.select().from(savedSearches).all();
    expect(rows).toHaveLength(3);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.query as any]));
    for (const q of Object.values(byName) as any[]) {
      expect(q.remote).toBe("true"); // every preset is remote-focused
    }
    const queries = (Object.values(byName) as any[]).map((q) => q.q);
    expect(queries).toContain("product manager");
    expect(queries).toContain("ai product");
    expect(queries).toContain("business analyst");
  });

  it("never touches a table that already has any saved search", async () => {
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

  it("is idempotent across restarts (second call adds nothing)", async () => {
    await ensureDefaultSavedSearches(bundle.db);
    const added = await ensureDefaultSavedSearches(bundle.db);
    expect(added).toBe(0);
    expect(await bundle.db.select().from(savedSearches).all()).toHaveLength(3);
  });
});
