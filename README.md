# Job Finder

Personal closed-loop job search for Shubhraj: fetch jobs, score them against the
resume profile, tailor docs, track every application event, ingest Gmail updates,
and queue safe ATS-hosted apply attempts for review.

## What It Does

- Fetches roles from keyless boards, Adzuna, optional Jooble, watchlisted ATS boards, and optional JobSpy.
- Scores eligible remote/India jobs with the saved resume profile and queues strong matches.
- Tailors resume/cover letter exports with ATS keyword coverage and retry gating.
- Tracks applications on a Kanban board with deadlines, events, history, ghosting, offers, and calendar feeds.
- Parses Gmail IMAP messages into confirmations, interviews, offers, and rejections.
- Prepares Greenhouse/Lever/Ashby apply attempts in review mode by default; it does not submit unless approved.
- Runs fetch/scoring and apply drains on demand. Gmail can also sync on a daily schedule.

## Requirements

- Node.js 22.x
- Optional for JobSpy: Python venv with `pip install -r requirements.txt`
- Optional for real apply review: `npx playwright install chromium`

## Setup

```bash
npm install
cp .env.example .env
```

The app works without keys. Add keys only for the sources/features you want.

Important DB precedence: `TURSO_DATABASE_URL` wins over `JOBFINDER_DB`. For a
truly local scratch run, unset `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, then
set `JOBFINDER_DB=/path/to/local.db` if desired.

## Run

```bash
npm run dev       # Express API + Vite UI
npm test          # vitest
npm run build     # production client build
npm start         # production Express server
```

## Key Environment Variables

- DB: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `JOBFINDER_DB`
- AI: `GEMINI_API_KEY`, `GEMINI_MODEL`, `LLM_PROVIDER`, `SCORE_BATCH_MAX`, `ATS_RETRY_MIN`
- Resume/export: `RESUME_PDF_PATH`, `RESUME_PARSE_MAX_TOKENS`, `EXPORT_DIR`
- Sources: `ADZUNA_*`, `JOOBLE_API_KEY`, `JOBSPY_*`, `PIPELINE_SCRAPE`
- Pipeline: `AUTO_APPLY_MIN_SCORE`, `AUTO_TAILOR_MAX`
- Email: `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `EMAIL_BACKFILL_DAYS`, `EMAIL_AUTO_MOVE`, `EMAIL_CONFIDENCE_MIN`, `GHOSTED_AFTER_DAYS`
- Apply worker: `APPLY_HEADLESS=1`, `APPLY_MAX_PER_RUN`, `APPLY_SCREENSHOT_DIR`

### Gmail Setup

1. Enable 2-Step Verification on the Gmail account.
2. Create an App Password for mail access.
3. Set `GMAIL_USER` and `GMAIL_APP_PASSWORD` in `.env`.
4. Use Settings → Sync Gmail now to check mail immediately. Confident job updates move the matching card. Updates without a confident match appear in the Inbox review queue. Set `EMAIL_AUTO_MOVE=0` to review all status changes.
5. In Tracking, open a card to save employer rejection feedback and personal notes. The Dashboard lists feedback for rejected cards.

Gmail ingestion uses local classification and IMAP read operations. It keeps job-related updates in Job Finder and does not change Gmail labels or read status.

### Apply Worker Setup

```bash
npx playwright install chromium
```

The worker runs in review mode: it can fill and screenshot supported ATS forms
when you drain the queue from the Apply tab, but approval is required before
submission.

## Deploy

`render.yaml` defines a Render web service. Set Turso and optional AI keys in the
Render dashboard. The Vercel frontend proxies API requests to Render.

For daily Gmail sync, set `GMAIL_USER` and `GMAIL_APP_PASSWORD` as private
Render environment variables. Set the same randomly generated `CRON_SECRET`
in Render and Vercel Production. The Vercel cron in `vercel.json` calls the
protected Render sync route daily during the 8 a.m. IST hour. Redeploy both
services after configuring their environment.

## Architecture

- `server/connectors/`: source connectors normalized to one job shape.
- `server/services/refresh.ts`: batched upsert, eligibility screen, deadline scan.
- `server/services/pipeline.ts`: refresh, select, score, queue, tailor.
- `server/services/applicationEvents.ts`: events, status history, ghosting.
- `server/services/email/`: IMAP transport, classify, match, ingest.
- `server/services/apply/`: ATS detection, form driver, mapping, worker.
- `client/src/`: React/Vite UI.
