import "dotenv/config";
import { initDb } from "../db/index.ts";
import { refresh } from "../services/refresh.ts";

/**
 * Standalone fetch used by `npm run fetch` and (in v3) the launchd daily job.
 * Shares the same connectors + DB as the server.
 */
async function main() {
  const bundle = await initDb();
  const result = await refresh(bundle);
  for (const s of result.sources) {
    console.log(`  ${s.label.padEnd(12)} ${s.status.padEnd(8)} ${s.count} jobs${s.error ? ` — ${s.error}` : ""}`);
  }
  console.log(`Done. ${result.totalUpserted} jobs upserted at ${result.ranAt}.`);
}

main().catch((err) => {
  console.error("fetch failed:", err);
  process.exit(1);
});
