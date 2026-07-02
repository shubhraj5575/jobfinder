# Role lock, eligibility screening, auto-apply pipeline & calendar feed

**Date:** 2026-07-02
**Context:** User asked to (1) narrow search strictly to their role — anything else
wastes API quota, (2) automate applying + resume tailoring, (3) sync with calendar,
(4) screen each job's details for eligibility (e.g. US-citizen-only listings must be
excluded — user is an Indian citizen, fresher). Session is autonomous; decisions
below derive from the resume ("BA final v2-2 (1).pdf" — Business Analyst focus,
0–2 yrs) and codebase evidence.

## Decisions

1. **Role lock (profile-driven).** The single source of truth for "my role" becomes
   `profile.targetRoles` (editable in the Profile tab). Pipeline candidate patterns
   derive from it (fallback: `TARGET_ROLES`). Defaults narrow to the BA family:
   `["Business Analyst", "Data Analyst", "Product Analyst"]` — LIKE matching means
   "Business Data Analyst", "Junior Business Analyst" etc. still match. The JobSpy
   scraper `TARGET_ROLES` and first-run saved-search presets narrow to the same
   list (fewer scrape passes = less API). Untouched legacy presets are replaced
   once; user-modified saved searches are never touched.

2. **Eligibility screening — two layers.**
   - *Layer 1 (free, regex)* — `server/services/eligibility.ts`, pure function
     `screenJob({title, location, description})` → `{status: "pass"|"review"|
     "blocked", reasons[]}`. Blockers: US-citizenship/green-card requirements,
     security clearance, explicit "no visa sponsorship", senior titles
     (senior/staff/principal/lead/director/head/VP/chief), ≥4 years minimum
     experience. "Review": US-based-remote hints, 3-year minimums. Stored on
     `jobs.eligibility` + `jobs.eligibility_reason`, computed at refresh-upsert;
     lazily backfilled for pre-existing rows during pipeline selection.
     **Blocked jobs are never sent to the LLM** — screening SAVES quota.
   - *Layer 2 (LLM, no extra calls)* — the scoring prompt additionally returns
     `eligibility: {eligible, flags[]}` judged against the profile's work-auth
     (Indian citizen, fresher, remote-from-India). Stored on
     `job_matches.eligible` + `job_matches.eligibility_flags`.
   - `/api/matches` hides blocked/ineligible jobs; chips surface "review" flags.

3. **Auto-apply pipeline.** New stages after `score`: `queue` → `tailor`.
   Qualifying = match score ≥ `AUTO_APPLY_MIN_SCORE` (env, default 70) AND not
   regex-blocked AND LLM `eligible !== false`.
   - *Queue*: auto-track qualifying jobs (status "Saved", note "🤖 Auto-queued…",
     `next_event_at` = +24h, title "Apply") — max 10/run, idempotent (existing
     applications never duplicated/overwritten).
   - *Tailor*: auto-generate resume + cover letter for qualifying jobs that have
     none yet, capped at `AUTO_TAILOR_MAX` (env, default 3) per run — tailoring is
     the most expensive LLM call. Queue runs first so `tailorJob` links the doc to
     the application row.
   - `opts.auto=false` (and route body `auto:false`) skips both stages.
   - **Non-goal: headless form submission.** Greenhouse/Lever/Ashby application
     POSTs need per-company API keys; portals require logins + CAPTCHAs and ban
     bots. The pipeline automates everything up to the submit click: the Saved
     column becomes the apply queue — each card carries tailored docs, answer
     bank, apply URL, and a calendar reminder.

4. **Calendar sync.** `buildCalendar(events[])` (multi-VEVENT VCALENDAR,
   `X-WR-CALNAME: JobFinder`); `buildIcs` delegates to it. New
   `GET /api/calendar.ics` — every scheduled next step as one subscribable feed
   (Google/Apple/Outlook "From URL"; auto-queued Apply events appear without any
   manual step). Board header gets a "📅 Calendar feed" copy-URL button.
   Per-application .ics + Google-template links stay.

5. **Profile data update.** `targetRoles` narrowed + `preferences.workAuth` set
   ("Indian citizen based in India; no US/EU work authorization; fresher 0–2 yrs;
   remote-from-India or India-located roles") via `PUT /api/profile` at verify
   time. profileHash change invalidates cached scores once (intended — scores
   must reflect eligibility).

## Schema (idempotent ALTERs in `migrate()`, mirrored in SCHEMA_SQL + drizzle)

- `jobs`: `eligibility TEXT` (`pass|review|blocked`, NULL = unscreened),
  `eligibility_reason TEXT` (human-readable, "; "-joined).
- `job_matches`: `eligible INTEGER` (bool, NULL = unknown/pre-upgrade),
  `eligibility_flags TEXT` (JSON string[]).

## Status shape

`PipelineStatus` += stages `"queue"|"tailor"`, fields `screenedOut` (blocked in
pool), `queued`, `toTailor`, `tailored`. Banner + completion toast updated.

## Test plan (vitest, in-memory libSQL — existing patterns)

- `eligibility.test.ts`: blocker/review/pass regex cases incl. false-positive
  guards ("visa sponsorship available" must pass).
- `migrate.test.ts`: legacy DB gains the 4 new columns.
- `calendar.test.ts`: multi-event feed, calendar name, still-valid single event.
- `scoring.test.ts`: eligibility parsed + stored; `listMatches` hides
  blocked/ineligible.
- `refresh.test.ts`: upsert stamps eligibility.
- `pipeline.test.ts`: profile-driven patterns; blocked excluded from candidates
  (and lazily screened); queue/tailor counts + rows + idempotent re-run;
  `auto:false` skips.
- `defaults.test.ts`: new presets; legacy-only tables reseeded; user rows kept.

## Implementation order

eligibility service → schema/migrate → calendar feed → scoring eligibility →
refresh screening → pipeline stages → defaults/config narrowing → routes →
client (types/api/chips/banner/subscribe) → full test run + tsc → live verify
(pipeline with small limit vs real Gemini) → profile update → commit.
