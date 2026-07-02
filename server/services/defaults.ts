import type { DbHandle } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";

/**
 * First-run remote/role presets for the saved-search bar — narrowed to the
 * user's actual role family (2026-07-02). Seeded once at boot when the table
 * is empty. A table containing ONLY untouched legacy presets is reseeded to
 * the new list; the moment the user saves or deletes anything, their choices
 * win and we never touch the table again.
 */
const DEFAULT_SEARCHES: { name: string; query: Record<string, unknown> }[] = [
  { name: "📊 Business Analyst · Remote", query: { q: "business analyst", remote: "true" } },
  { name: "📈 Data Analyst · Remote", query: { q: "data analyst", remote: "true" } },
  { name: "🧭 Product Analyst · Remote", query: { q: "product analyst", remote: "true" } },
];

/** Presets seeded by older builds — replaceable because we created them. */
const LEGACY_SEARCH_NAMES = new Set([
  "🎯 Product Manager · Remote",
  "🤖 AI PM · Remote",
  "📊 Business Analyst · Remote",
]);

/** Returns how many presets were inserted (0 when the user's rows were kept). */
export async function ensureDefaultSavedSearches(db: DbHandle): Promise<number> {
  const existing = await db.select().from(savedSearches).all();

  // Reseed only the exact untouched legacy trio — any add/delete/rename by the
  // user (even down to one legacy-named row) means the table is theirs now.
  const onlyLegacy =
    existing.length === LEGACY_SEARCH_NAMES.size &&
    new Set(existing.map((s) => s.name)).size === LEGACY_SEARCH_NAMES.size &&
    existing.every((s) => LEGACY_SEARCH_NAMES.has(s.name));
  if (onlyLegacy) {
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
