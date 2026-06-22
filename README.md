# Job Finder

A personal, local job-search, tracking (and soon AI-tailoring) tool. Runs entirely
on your machine — no accounts, no hosting, no paid APIs. Aggregates remote jobs from
free sources, lets you filter and track applications on a Kanban board.

## Status: v1 — Search + Filters + Tracking ✅

- **Sources:** Remotive + Arbeitnow (keyless) and Adzuna (optional free key).
- **Search & filters:** keyword, source, remote/onsite, date posted, employment
  type, category, location, salary-present, skill tags. Saved searches persist.
- **Tracking:** Kanban board (`Saved → Applied → Interviewing → Offer → Rejected`)
  with drag-between-columns, plus a stats view (pipeline, over-time, response rate).
- **Per-job drawer:** full sanitized description, apply link, status, tags.

> v2 (AI resume tailoring with Gemini) and v3 (automation + more sources) are planned.

## Requirements

- Node.js 20+ (built/tested on Node 22).

## Setup

```bash
npm install
cp .env.example .env     # optional — the app runs fine with no keys
```

`.env` is entirely optional. Keyless sources (Remotive, Arbeitnow) work out of the
box. To enable the Adzuna aggregator, add a free `ADZUNA_APP_ID` / `ADZUNA_APP_KEY`
from https://developer.adzuna.com.

## Run (development)

```bash
npm run dev
```

This starts the Express API (internal, port 8787) and the Vite dev server (UI).
Open the URL Vite prints (default http://localhost:5173). Click **Refresh** to pull
the latest jobs.

## Run (production)

```bash
npm run build      # builds the SPA into dist-client/
npm start          # Express serves the SPA + API on PORT (default 8787)
```

## Other commands

```bash
npm run fetch      # pull all sources once from the CLI (used by the v3 scheduler)
npm test           # run the unit tests (normalize, mappers, refresh idempotency)
```

## How it works

- **Connectors** (`server/connectors/`) each `fetch()` a source and `map*()` it into
  one unified `Job` shape. Add a source by dropping a connector into the registry.
- **Dedup / refresh** (`server/services/refresh.ts`): every job gets a `dedup_key`
  (`company | title | url-host`); refresh upserts on it, so re-fetching is idempotent.
  Sources are isolated — a down source is skipped, not fatal.
- **Storage:** one SQLite file at `data/jobfinder.db` (via Drizzle + better-sqlite3).
  Saved searches and tracking survive restarts.
- **API:** `/api/search`, `/api/meta`, `/api/jobs/:id`, `/api/refresh`,
  `/api/applications` (CRUD), `/api/saved-searches`, `/api/stats`.
- **UI:** Vite + React + Tailwind SPA (`client/`). In dev, Vite proxies `/api` to
  Express; in prod, Express serves the built SPA.
