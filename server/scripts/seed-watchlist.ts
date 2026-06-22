import "dotenv/config";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { initDb, type DbHandle } from "../db/index.ts";
import { watchlistCompanies } from "../db/schema.ts";
import type { BoardType } from "../connectors/watchlist.ts";

export interface SeedCompany {
  boardType: BoardType;
  slug: string;
  label: string;
}

/**
 * Curated AI / AI-adjacent companies to follow directly via their ATS boards —
 * directly relevant to AI-PM targeting. Every slug + board was verified live
 * (2026-06-22) against the Greenhouse/Ashby/Lever public endpoints. Edit freely.
 */
export const AI_COMPANIES: SeedCompany[] = [
  { boardType: "greenhouse", slug: "anthropic", label: "Anthropic" },
  { boardType: "ashby", slug: "openai", label: "OpenAI" },
  { boardType: "lever", slug: "mistral", label: "Mistral AI" },
  { boardType: "ashby", slug: "cohere", label: "Cohere" },
  { boardType: "ashby", slug: "elevenlabs", label: "ElevenLabs" },
  { boardType: "greenhouse", slug: "scaleai", label: "Scale AI" },
  { boardType: "greenhouse", slug: "databricks", label: "Databricks" },
  { boardType: "greenhouse", slug: "togetherai", label: "Together AI" },
  { boardType: "greenhouse", slug: "deepmind", label: "Google DeepMind" },
  { boardType: "ashby", slug: "character", label: "Character.AI" },
  { boardType: "ashby", slug: "harvey", label: "Harvey" },
  { boardType: "ashby", slug: "sierra", label: "Sierra" },
  { boardType: "ashby", slug: "writer", label: "Writer" },
  { boardType: "ashby", slug: "weaviate", label: "Weaviate" },
  { boardType: "ashby", slug: "notion", label: "Notion" },
  { boardType: "greenhouse", slug: "figma", label: "Figma" },
  { boardType: "greenhouse", slug: "vercel", label: "Vercel" },
  { boardType: "ashby", slug: "linear", label: "Linear" },
  { boardType: "ashby", slug: "ramp", label: "Ramp" },
];

/**
 * Insert any companies not already present (matched on board_type + slug).
 * Idempotent: returns the number of NEW rows added. No unique constraint on the
 * table, so we existence-check per row (same approach as the POST route).
 */
export async function seedWatchlist(
  db: DbHandle,
  companies: SeedCompany[] = AI_COMPANIES
): Promise<number> {
  let added = 0;
  for (const c of companies) {
    const existing = await db
      .select()
      .from(watchlistCompanies)
      .where(
        and(
          eq(watchlistCompanies.boardType, c.boardType),
          eq(watchlistCompanies.slug, c.slug)
        )
      )
      .get();
    if (existing) continue;
    await db.insert(watchlistCompanies)
      .values({ boardType: c.boardType, slug: c.slug, label: c.label })
      .run();
    added++;
  }
  return added;
}

async function main() {
  const { db } = await initDb();
  const added = await seedWatchlist(db);
  console.log(
    `[seed-watchlist] added ${added} new company board(s); ${AI_COMPANIES.length} in seed list. ` +
      `Run \`npm run fetch\` to pull their open roles via the watchlist connector.`
  );
}

// Only run when invoked directly (not when imported by tests).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("seed-watchlist failed:", err);
    process.exit(1);
  });
}
