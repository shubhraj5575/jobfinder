import type { DbHandle } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";

/**
 * First-run remote/role presets for the saved-search bar. Seeded once at boot
 * when the table is empty — the moment the user saves or deletes anything,
 * their choices win and we never re-seed.
 */
const DEFAULT_SEARCHES: { name: string; query: Record<string, unknown> }[] = [
  { name: "🎯 Product Manager · Remote", query: { q: "product manager", remote: "true" } },
  { name: "🤖 AI PM · Remote", query: { q: "ai product", remote: "true" } },
  { name: "📊 Business Analyst · Remote", query: { q: "business analyst", remote: "true" } },
];

/** Returns how many presets were inserted (0 when the table wasn't empty). */
export async function ensureDefaultSavedSearches(db: DbHandle): Promise<number> {
  const existing = await db.select().from(savedSearches).limit(1).all();
  if (existing.length) return 0;

  const now = new Date().toISOString();
  for (const s of DEFAULT_SEARCHES) {
    await db.insert(savedSearches).values({ ...s, createdAt: now }).run();
  }
  return DEFAULT_SEARCHES.length;
}
