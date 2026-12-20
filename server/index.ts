import "dotenv/config";
import express from "express";
import cors from "cors";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { initDb } from "./db/index.ts";
import { jobsRouter } from "./routes/jobs.ts";
import { applicationsRouter } from "./routes/applications.ts";
import { savedSearchesRouter } from "./routes/savedSearches.ts";
import { watchlistRouter } from "./routes/watchlist.ts";
import { profileRouter } from "./routes/profile.ts";
import { scoringRouter } from "./routes/scoring.ts";
import { answerBankRouter } from "./routes/answerBank.ts";
import { tailoringRouter } from "./routes/tailoring.ts";
import { pipelineRouter } from "./routes/pipeline.ts";
import { exportsRouter } from "./routes/exports.ts";
import { eventsRouter } from "./routes/events.ts";
import { emailRouter } from "./routes/email.ts";
import { applyAttemptsRouter } from "./routes/applyAttempts.ts";
import { referralsRouter } from "./routes/referrals.ts";
import { ensureDefaultSavedSearches } from "./services/defaults.ts";
import { syncGmail } from "./services/email/sync.ts";
import { gmailConfigured } from "./services/email/transport.ts";
import { installAuth } from "./auth.ts";

const isProd = process.env.NODE_ENV === "production";
// In prod, Express is the only server and owns the public PORT. In dev, Vite is
// the front door (and takes PORT from tooling), so Express uses a fixed internal
// API_PORT that Vite proxies to — keeping the two off each other's port.
const PORT = isProd
  ? Number(process.env.PORT) || 8787
  : Number(process.env.API_PORT) || 8787;
const __dirname = dirname(fileURLToPath(import.meta.url));
const clientDir = join(__dirname, "..", "dist-client");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.get("/api/cron/gmail", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const provided = Buffer.from(req.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  res.set("Cache-Control", "no-store");
  if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return res.sendStatus(401);
  }
  if (!gmailConfigured()) return res.status(503).json({ error: "Gmail is not configured" });
  return res.json(await syncGmail(bundle));
});
installAuth(app);

// Ensure the DB + schema exist before serving (libSQL/Turso init is async).
const bundle = await initDb();
const { db } = bundle;
// First run only: seed the remote PM / AI PM / BA saved-search presets.
await ensureDefaultSavedSearches(db);

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api", jobsRouter);
app.use("/api", applicationsRouter);
app.use("/api", savedSearchesRouter);
app.use("/api", watchlistRouter);
app.use("/api", profileRouter);
app.use("/api", scoringRouter);
app.use("/api", answerBankRouter);
app.use("/api", tailoringRouter);
app.use("/api", pipelineRouter);
app.use("/api", exportsRouter);
app.use("/api", eventsRouter);
app.use("/api", emailRouter);
app.use("/api", applyAttemptsRouter);
app.use("/api", referralsRouter);

// Serve the built SPA in production. In dev, Vite serves it and proxies /api.
if (isProd) {
  app.use(express.static(clientDir));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api")) return next();
    res.sendFile(join(clientDir, "index.html"));
  });
}

// JSON error handler (Express 5 forwards async rejections here).
app.use(
  (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[api error]", message);
    res.status(500).json({ error: message });
  }
);

app.listen(PORT, () => {
  console.log(`Job Finder API listening on http://localhost:${PORT}`);
  if (!isProd) console.log("Dev: run `npm run dev:web` (or `npm run dev`) for the UI on :5173");
});
