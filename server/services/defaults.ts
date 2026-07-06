import type { DbHandle } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";

/**
 * First-run role presets for the saved-search bar: the user's role family,
 * remote anywhere + onsite India (2026-07-06). Seeded at boot when the table
 * is empty. A table containing ONLY an untouched preset generation we seeded
 * earlier is reseeded to the current list; the moment the user saves, deletes
 * or renames anything, their choices win and we never touch the table again.
 * Query fields mirror the client's filtersToParams: q / remote / location.
 */
const DEFAULT_SEARCHES: { name: string; query: Record<string, unknown> }[] = [
  { name: "📊 Business Analyst · Remote", query: { q: "business analyst", remote: "true" } },
  { name: "📈 Data Analyst · Remote", query: { q: "data analyst", remote: "true" } },
  { name: "🧭 Product Analyst · Remote", query: { q: "product analyst", remote: "true" } },
  { name: "📊 Business Analyst · India", query: { q: "business analyst", location: "India" } },
  { name: "📈 Data Analyst · India", query: { q: "data analyst", location: "India" } },
  { name: "🧭 Product Analyst · India", query: { q: "product analyst", location: "India" } },
];

/**
 * Every preset generation an older build seeded — replaceable because we
 * created them. A table that is EXACTLY one untouched generation (same names,
 * nothing added/removed) gets upgraded to DEFAULT_SEARCHES on boot; anything
 * else non-empty is the user's.
 */
const LEGACY_PRESET_GENERATIONS: ReadonlySet<string>[] = [
  // gen-1 (pre role-narrowing)
  new Set(["🎯 Product Manager · Remote", "🤖 AI PM · Remote", "📊 Business Analyst · Remote"]),
  // gen-2 (remote-only trio, pre India seeds). Accepted narrow reversion: a
  // user who deletes exactly the 3 India presets leaves this trio by name and
  // gets the India seeds back on next boot.
  new Set([
    "📊 Business Analyst · Remote",
    "📈 Data Analyst · Remote",
    "🧭 Product Analyst · Remote",
  ]),
];

/** Returns how many presets were inserted (0 when the user's rows were kept). */
export async function ensureDefaultSavedSearches(db: DbHandle): Promise<number> {
  const existing = await db.select().from(savedSearches).all();

  // Reseed only an exact untouched generation — any add/delete/rename by the
  // user (even down to one preset-named row) means the table is theirs now.
  const names = existing.map((s) => s.name);
  const untouchedGeneration = LEGACY_PRESET_GENERATIONS.some(
    (gen) =>
      names.length === gen.size &&
      new Set(names).size === gen.size &&
      names.every((n) => gen.has(n))
  );
  if (untouchedGeneration) {
    await db.delete(savedSearches).run();
  } else if (existing.length) {
    return 0; // user-shaped table — hands off
  }

  const now = new Date().toISOString();
  for (const s of DEFAULT_SEARCHES) {
    await db.insert(savedSearches).values({ ...s, createdAt: now }).run();
  }
  return DEFAULT_SEARCHES.length;
}
