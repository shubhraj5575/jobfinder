# Job Finder

A personal, local job-search, tracking (and soon AI-tailoring) tool. Runs entirely
on your machine — no accounts, no hosting, no paid APIs. Aggregates remote jobs from
free sources, lets you filter and track applications on a Kanban board.

## Status: v4 — One-click pipeline + Matches + Calendar ✅

- **⚡ One-click pipeline:** fetches remote jobs from every source, picks remote
  Product Manager / AI PM / Business Analyst roles, and AI-scores them against
  your resume — one button, live progress banner, lands on the **Matches** tab.
- **✨ Matches view:** all scored jobs ranked best-first, with archetype,
  rationale and per-dimension scores; "Score 10 more" works through the backlog
  (free-tier-friendly batches).
- **Remote-first search:** filters default to Remote; seeded saved searches for
  PM / AI PM / BA. Sources: 10+ keyless boards + JobSpy scraper + your
  Greenhouse/Ashby/Lever company watchlist.
- **Tracking:** Kanban board (`Saved → Applied → Interviewing → Offer → Rejected`)
  with drag-between-columns, AI-score chips, plus a stats view.
- **📅 Calendar:** schedule a next step (interview / follow-up / apply deadline)
  on any tracked job — one-click **Google Calendar** link or **.ics download**
  (Apple/Outlook), overdue chips on the board.
- **AI (Gemini free tier):** match scoring vs your parsed resume profile +
  per-job tailored resume & cover letter + answer bank for quick-copy.

## Requirements

- Node.js 20+ (built/tested on Node 22).

## Setup

```bash
npm install
cp .env.example .env     # optional — the app runs fine with no keys
```

`.env` is entirely optional. Keyless sources (Remotive, Arbeitnow) work out of the
box. To enable the Adzuna aggregator, add a free `ADZUNA_APP_ID` / `ADZUNA_APP_KEY`
from https://developer.adzuna.com — Adzuna is searched **per target role**
(`what=Business Analyst`, …) within `ADZUNA_COUNTRY` / `ADZUNA_WHERE` (default:
India), so it contributes relevant analyst jobs with salary data, not just the
newest 50 postings of any kind.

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

## Deploy (Render + Turso — 100% free & persistent)

The database is libSQL/SQLite: a local file in dev, or a hosted **Turso** database
in production. Turso's free tier makes the data durable, so the app deploys fully
free on **Render's free plan** with no disk. [`render.yaml`](render.yaml) is a ready
Blueprint. (Vercel is unsuitable — serverless functions can't run this persistent,
long-lived server.)

1. **Create a free Turso DB** at [turso.tech](https://turso.tech) (or the CLI:
   `turso db create jobfinder` then `turso db show --url jobfinder` and
   `turso db tokens create jobfinder`). Note the `libsql://…` URL + auth token.
2. Render dashboard → **New → Blueprint** → connect this repo. Render reads
   `render.yaml`: builds with `npm ci --include=dev && npm run build`, starts `npm start`.
3. In the service's **Environment** tab set `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`
   (persistence), and optionally `GEMINI_API_KEY` (AI scoring/tailoring — omit to run
   without AI).
4. Open the URL → click **↻ Refresh** to pull the worldwide-remote sources. Data now
   persists across restarts/redeploys (it lives in Turso, not on Render).

> Without the `TURSO_*` vars the app uses a local libSQL file — fine for dev, but on
> Render free that file is ephemeral (resets on restart). Set the Turso vars for
> durable data. JobSpy scraping (Indeed/Naukri/…) needs Python + `python-jobspy` on
> the host, so it stays dormant on a plain Node deploy — keyless sources + watchlist
> + AI all work. Railway/Fly.io work the same way.

## Other commands

```bash
npm run fetch      # pull all sources once from the CLI (used by the v3 scheduler)
npm run fetch:jobspy  # scrape the big boards (Indeed/Naukri/Google/…) — see below
npm test           # run the unit tests (normalize, mappers, refresh idempotency)
```

## Optional: JobSpy scraping (Indeed, Naukri, Google, LinkedIn, …)

The keyless APIs skew remote/tech. To reach roles like **AI Product Manager** in
**India**, the app can scrape the big boards via [JobSpy](https://github.com/cullenwatson/JobSpy)
through a one-shot Python sidecar (`server/scrape.py`). It's **off until installed**:

```bash
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt   # python-jobspy
# Tell the app which interpreter has JobSpy (add to .env):
echo "JOBSPY_PYTHON=$(pwd)/.venv/bin/python" >> .env
npm run fetch:jobspy                           # scrape now
```

- **Edit the roles** you want in `server/connectors/jobspy.config.ts` (`TARGET_ROLES`).
- **Defaults:** Indeed, Naukri and Google are on (India + remote slices). LinkedIn,
  Glassdoor and ZipRecruiter are off — they rate-limit hard unproxied; enable via
  `JOBSPY_*_ENABLED=1` (and ideally `JOBSPY_PROXIES`).
- **Reality check (unproxied):** scraping gets blocked far faster than keyed APIs.
  In testing, only **Indeed** returned results from a plain IP; Naukri answered
  `406 recaptcha` and Google returned 0 rows. Those boards stay wired and activate
  with a proxy or a different IP — until then they log a `[jobspy:<board>]` error
  and contribute nothing. Each board is isolated; a blocked board never aborts the run.
- **Cadence:** run `fetch:jobspy` on a **conservative, jittered** schedule (≈ daily),
  separate from and less frequent than the fast keyless refresh. It never runs on the
  fast **↻ Refresh** button.
- **⚡ Pipeline runs scrape too:** once `JOBSPY_PYTHON` is set, the one-click
  pipeline's refresh stage includes the enabled boards (jittered, sequential —
  expect runs to take ~1–3 min longer). Set `PIPELINE_SCRAPE=0` to keep ⚡
  API-only; the ↻ Refresh button and `npm run fetch` stay keyless/fast either way.

Each board is its own `source` (`indeed`, `naukri`, …), so cross-source dedup and the
UI source filters work, and a posting found on two boards collapses to one card.

## Optional: AI match-scoring, tailoring & apply-assist

Set **any one** LLM provider key and the app unlocks AI features. With no key it runs
fully and the AI affordances stay hidden — zero cost, nothing breaks.

```bash
echo "GEMINI_API_KEY=your-free-tier-key" >> .env   # or CLAUDE_/OPENAI_/OPENROUTER_API_KEY
```

- **Profile tab** — save your resume profile (summary, target roles/archetypes, skills,
  preferences). Drives scoring + tailoring. (`server/services/profile.ts`, Zod-validated.)
- **Match scoring** — open a job → **✨ Score match**. A/B/C/D/F-style 0–100 score with a
  per-dimension breakdown (skills / seniority / domain / location) + archetype + rationale.
  Scores are **cached** on `(job, profile)` — a job re-fetch or profile edit re-scores
  exactly once; nothing re-scores otherwise. Scoring is **lazy** (button only) — never on
  refresh. Sort search results by score with the "Sort by match score" toggle.
- **Tailoring** — **✨ Tailor resume + cover letter** generates ATS-keyword-mirrored
  markdown you copy into the real application. Latest-wins; snapshots the match score.
- **Answer bank** — canonical application answers (visa, notice, expected salary, …) with
  quick-copy buttons in the job drawer.
- **Safety:** the system **never logs into a job site or submits anything** — it produces
  text and opens the posting in a new tab ("Open & apply ↗") for you to apply yourself.

Provider preference order is gemini → claude → openai → openrouter (override with
`LLM_PROVIDER`). Defaults: Gemini `gemini-2.5-flash`, Claude `claude-opus-4-8` — override
any with `*_MODEL`. See `.env.example`.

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
