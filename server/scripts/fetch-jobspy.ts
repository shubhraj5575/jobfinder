import "dotenv/config";
import { initDb } from "../db/index.ts";
import { refresh } from "../services/refresh.ts";
import { jobSpyConnectors } from "../connectors/jobspy.ts";
import type { Connector } from "../connectors/types.ts";

/**
 * Standalone JobSpy scrape, separate from `npm run fetch` (the fast keyless
 * refresh). Scraping is slow and rate-limited, so this runs on its own
 * conservative, jittered cron — never on the UI refresh path.
 *
 *   npm run fetch:jobspy
 *
 * Needs JobSpy installed (see requirements.txt) and, ideally,
 * JOBSPY_PYTHON pointing at that venv's interpreter. Disabled boards skip
 * cleanly; per-board errors are logged but never abort the run.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wrap each board's `fetch` with a small random pre-delay. `refresh` runs
 * connectors sequentially, so this spaces out subprocess spawns instead of
 * firing every scraper back-to-back (which gets blocked faster).
 */
function jittered(connectors: Connector[]): Connector[] {
  return connectors.map((c) => ({
    ...c,
    fetch: async () => {
      await sleep(1500 + Math.floor(Math.random() * 4000)); // 1.5–5.5s
      return c.fetch();
    },
  }));
}

async function main() {
  const { db } = await initDb();
  const enabled = jobSpyConnectors.filter((c) => c.enabled()).map((c) => c.name);
  console.log(
    `[jobspy] ${jobSpyConnectors.length} boards configured; enabled: ${
      enabled.join(", ") || "none (is JobSpy installed? set JOBSPY_PYTHON)"
    }`
  );
  const result = await refresh(db, { connectors: jittered(jobSpyConnectors) });
  for (const s of result.sources) {
    console.log(
      `  ${s.label.padEnd(14)} ${s.status.padEnd(8)} ${s.count} jobs${
        s.error ? ` — ${s.error}` : ""
      }`
    );
  }
  console.log(`Done. ${result.totalUpserted} jobs upserted at ${result.ranAt}.`);
}

main().catch((err) => {
  console.error("fetch:jobspy failed:", err);
  process.exit(1);
});
