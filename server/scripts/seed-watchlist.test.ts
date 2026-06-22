import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { seedWatchlist, AI_COMPANIES } from "./seed-watchlist.ts";
import { watchlistCompanies } from "../db/schema.ts";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("seedWatchlist", () => {
  it("inserts the AI companies into an empty watchlist", async () => {
    const added = await seedWatchlist(bundle.db, AI_COMPANIES);
    expect(added).toBe(AI_COMPANIES.length);
    expect(
      (await bundle.db.select().from(watchlistCompanies).all()).length
    ).toBe(AI_COMPANIES.length);
  });

  it("is idempotent: seeding twice adds nothing the second time", async () => {
    await seedWatchlist(bundle.db, AI_COMPANIES);
    const added = await seedWatchlist(bundle.db, AI_COMPANIES);
    expect(added).toBe(0);
    expect(
      (await bundle.db.select().from(watchlistCompanies).all()).length
    ).toBe(AI_COMPANIES.length);
  });

  it("every seeded company has a known board type and a slug", () => {
    expect(AI_COMPANIES.length).toBeGreaterThan(0);
    for (const c of AI_COMPANIES) {
      expect(["greenhouse", "ashby", "lever"]).toContain(c.boardType);
      expect(c.slug).toBeTruthy();
      expect(c.label).toBeTruthy();
    }
  });
});
