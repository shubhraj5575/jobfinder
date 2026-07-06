import "dotenv/config";
import { initDb } from "../db/index.ts";
import { refresh } from "../services/refresh.ts";
import { jobSpyConnectors, jittered } from "../connectors/jobspy.ts";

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

async function main() {
  const bundle = await initDb();
  const enabled = jobSpyConnectors.filter((c) => c.enabled()).map((c) => c.name);
  console.log(
    `[jobspy] ${jobSpyConnectors.length} boards configured; enabled: ${
      enabled.join(", ") || "none (is JobSpy installed? set JOBSPY_PYTHON)"
    }`
  );
  const result = await refresh(bundle, { connectors: jittered(jobSpyConnectors) });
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
