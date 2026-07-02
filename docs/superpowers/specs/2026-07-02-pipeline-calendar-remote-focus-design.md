# One-click pipeline, remote/role focus, calendar & kanban polish

**Date:** 2026-07-02
**Context:** User asked for: full pipeline in the webapp, search focused on remote
PM / AI PM / BA roles, resume matching, "add to calendar", kanban, everything easy.
Session is autonomous — decisions below were made from codebase evidence and the
user's standing goals (fresher, remote-worldwide, PM/AI PM/BA target roles).

## Already in place (verified, no work needed)

- Kanban board with drag-and-drop (`client/src/components/Board.tsx`) + application
  CRUD (`server/routes/applications.ts`) + stats.
- AI match scoring vs. resume profile — profile row **already parsed from
  "BA final v2-2 (1).pdf"** (updated 2026-06-24), targetRoles already include
  PM / AI PM / BA. `TARGET_ROLES` in `jobspy.config.ts` already covers the roles.
- Multi-source refresh (9 connectors + JobSpy sidecar + ATS watchlist, 19 companies).
- DB: Turso (hosted libSQL). Current data: 925 jobs (639 remote), 0 scores,
  0 saved searches, 0 applications.

## Gaps this design closes

1. **F1 — One-click pipeline.** Today: "Refresh" only fetches; scoring is manual
   per-job. Add `POST /api/pipeline/run` (async job, in-memory status singleton) +
   `GET /api/pipeline/status` (poll). Stages: `refresh` → candidate selection
   (remote=1, title LIKE any target-role pattern, unscored first, newest first) →
   `score` via existing `scoreTopN` (≤ SCORE_BATCH_MAX=10/run — gentle on Gemini
   free tier) → `done`. If LLM/profile missing, refresh still runs and status
   carries a `warning` instead of failing. 409 when a run is already active.
2. **F2 — Matches view.** New "Matches" tab rendering existing `GET /api/matches`
   (ranked by score): score badge, archetype, rationale, remote chip, Track button,
   click-through to the existing drawer. Pipeline completion auto-switches here.
   Empty state carries the "Run pipeline" CTA.
3. **F3 — Remote-first defaults + role presets.** Client default filters change to
   `remote: "true"` (DEFAULT_FILTERS; Reset returns to it). On boot, if
   `saved_searches` is empty, seed three presets: "🎯 PM · Remote"
   (`q="product manager"`), "🤖 AI PM · Remote" (`q="ai product"`),
   "📊 Business Analyst · Remote" (`q="business analyst"`), all `remote:"true"`.
   Idempotent (only seeds an empty table).
4. **F4 — Calendar.** Two nullable columns on `applications`: `next_event_at`
   (ISO), `next_event_title`. Idempotent ALTER in `migrate()` (same pattern as
   `merge_key`). `PATCH /api/applications/:id` accepts them. New
   `GET /api/applications/:id/calendar.ics` → RFC-5545 VEVENT download (60-min
   event, escaped text, UTC dates, folded lines). Client also builds a
   no-OAuth Google Calendar template URL. Drawer gets a "Next step" editor
   (title presets by status: Saved→"Apply", Applied→"Follow up",
   Interviewing→"Interview") + notes textarea; kanban cards show a 📅 chip
   (red when overdue).
5. **F5 — Kanban polish.** `GET /api/applications` attaches cached match per job
   (read-time, no LLM) so cards can show the score chip alongside the 📅 chip.

**Non-goals:** OAuth calendar sync (ICS + template URL cover every calendar app
with zero setup), client-side test infra, proxy setup for dormant JobSpy boards,
changing the scoring/tailoring prompts, auto-submitting applications.

## Architecture notes

- Pipeline state is a module-level singleton in `server/services/pipeline.ts`
  (single-process server; survives navigation because the client just polls).
  Injectable `connectors`, `provider`, `now` keep it testable like `refresh()`.
- Candidate patterns derive from `TARGET_ROLES` + {"product owner",
  "product analyst"} (profile targets include Product Analyst), lowercased
  `LIKE %…%` against title.
- ICS generation is a pure function in `server/services/calendar.ts` — unit-tested
  for escaping/date format/folding; the route stays thin.
- Client polls `GET /api/pipeline/status` every 2s while running; banner under the
  header shows stage + scored count; completion → toast + switch to Matches.

## Test plan (server-side, vitest, in-memory libSQL — repo's existing pattern)

- `migrate()` adds the two new columns to a pre-existing DB; schema accepts rows
  with the new fields.
- `calendar.test.ts`: escaping (`,;\n\\`), UTC date format, VEVENT structure,
  line folding, 60-min duration.
- `pipeline.test.ts`: candidate selection (remote-only, role-title match,
  unscored-first, limit); full run with fake connector + mock provider (stage
  transitions, counts, `job_matches` rows written); concurrent-run guard;
  no-provider → warning + refresh still runs.
- `defaults.test.ts`: seeds exactly 3 presets into an empty table; no-op when
  any row exists.

## Implementation order

1. Schema + migrate (columns) — tests first.
2. `calendar.ts` service — tests first.
3. `pipeline.ts` service + `defaults.ts` seeding — tests first.
4. Routes: pipeline router, ICS endpoint, PATCH extension, match attach on
   applications list; wire seeding in `server/index.ts`.
5. Client: types + api + DEFAULT_FILTERS; Matches tab; pipeline button/banner;
   drawer next-step + notes; board chips.
6. Full test run + `tsc --noEmit` (root + client) + live preview verification
   (pipeline run against real sources, board drag, ICS download, calendar URL).
7. Commit.
