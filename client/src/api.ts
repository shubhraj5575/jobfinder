import type {
  ApplicationPatch,
  ApplicationEvent,
  ApplyAttempt,
  ApplyAttemptStatus,
  ApplicationStatus,
  ApplicationWithJob,
  Application,
  AnswerBankRow,
  BoardType,
  EmailRow,
  EmailStatus,
  Filters,
  Job,
  JobMatch,
  Meta,
  PipelineStatus,
  Profile,
  ProfileRow,
  RefreshResult,
  SavedSearch,
  Stats,
  StatusHistory,
  TailoredDoc,
  WatchlistCompany,
} from "./types";

async function http<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/** Turn UI filters into /search query params (only meaningful ones). */
export function filtersToParams(f: Partial<Filters>): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.sources?.length) p.set("sources", f.sources.join(","));
  if (f.tags?.length) p.set("tags", f.tags.join(","));
  if (f.category) p.set("category", f.category);
  if (f.employmentType) p.set("employmentType", f.employmentType);
  if (f.remote && f.remote !== "any") p.set("remote", f.remote);
  if (f.since) p.set("since", f.since);
  if (f.location) p.set("location", f.location);
  if (f.hasSalary) p.set("hasSalary", "true");
  return p.toString();
}

export const api = {
  search: (f: Partial<Filters>, limit = 60, offset = 0) =>
    http<{ jobs: Job[]; total: number; limit: number; offset: number }>(
      `/api/search?${filtersToParams(f)}&limit=${limit}&offset=${offset}`
    ),
  meta: () => http<Meta>("/api/meta"),
  job: (id: number) =>
    http<{ job: Job; application: Application | null; match: JobMatch | null }>(`/api/jobs/${id}`),
  refresh: () => http<RefreshResult>("/api/refresh", { method: "POST" }),

  referrals: <T,>() => http<T>("/api/referrals"),
  saveReferral: (id: number | null, data: unknown) => http(`/api/referrals${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body: JSON.stringify(data) }),
  applications: () => http<ApplicationWithJob[]>("/api/applications"),
  track: (jobId: number, status: ApplicationStatus = "Saved") =>
    http<Application>("/api/applications", {
      method: "POST",
      body: JSON.stringify({ jobId, status }),
    }),
  updateApplication: (id: number, patch: ApplicationPatch) =>
    http<Application>(`/api/applications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteApplication: (id: number) =>
    http<{ ok: true }>(`/api/applications/${id}`, { method: "DELETE" }),
  /** Direct download URL for the application's scheduled event as .ics. */
  icsUrl: (id: number) => `/api/applications/${id}/calendar.ics`,
  /** Subscribable all-events feed — paste into Google/Apple "add calendar from URL". */
  calendarFeedUrl: () => `${window.location.origin}/api/calendar.ics`,
  events: (applicationId: number) =>
    http<ApplicationEvent[]>(`/api/applications/${applicationId}/events`),
  createEvent: (
    applicationId: number,
    body: Pick<ApplicationEvent, "kind" | "title" | "at"> &
      Partial<Pick<ApplicationEvent, "durationMinutes" | "notes">>
  ) =>
    http<ApplicationEvent>(`/api/applications/${applicationId}/events`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateEvent: (
    id: number,
    patch: Partial<Pick<ApplicationEvent, "kind" | "title" | "at" | "durationMinutes" | "notes" | "completed">>
  ) =>
    http<ApplicationEvent>(`/api/events/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteEvent: (id: number) =>
    http<{ ok: true }>(`/api/events/${id}`, { method: "DELETE" }),
  history: (applicationId: number) =>
    http<StatusHistory[]>(`/api/applications/${applicationId}/history`),
  emailStatus: () => http<EmailStatus>("/api/email/status"),
  pollEmail: () =>
    http<{
      fetched: number;
      inserted: number;
      duplicates: number;
      moved: number;
      eventsCreated: number;
      needsReview: number;
    }>("/api/email/poll", { method: "POST" }),
  emails: (filter: "review" | "all" | "rejection" = "review") =>
    http<EmailRow[]>(`/api/emails?filter=${filter}`),
  linkEmail: (id: number, body: { applicationId: number; move?: boolean }) =>
    http<EmailRow>(`/api/emails/${id}/link`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  dismissEmail: (id: number) =>
    http<EmailRow>(`/api/emails/${id}/dismiss`, { method: "POST" }),
  createApplyAttempt: (applicationId: number, applyUrl?: string) =>
    http<ApplyAttempt>(`/api/applications/${applicationId}/apply-attempts`, {
      method: "POST",
      body: JSON.stringify(applyUrl ? { applyUrl } : {}),
    }),
  applyAttempts: (params: { status?: ApplyAttemptStatus; applicationId?: number } = {}) => {
    const p = new URLSearchParams();
    if (params.status) p.set("status", params.status);
    if (params.applicationId) p.set("applicationId", String(params.applicationId));
    return http<ApplyAttempt[]>(`/api/apply-attempts?${p.toString()}`);
  },
  applyAttemptScreenshotUrl: (id: number) => `/api/apply-attempts/${id}/screenshot`,
  approveApplyAttempt: (id: number) =>
    http<ApplyAttempt>(`/api/apply-attempts/${id}/approve`, { method: "POST" }),
  cancelApplyAttempt: (id: number) =>
    http<ApplyAttempt>(`/api/apply-attempts/${id}/cancel`, { method: "POST" }),
  /** Direct download URLs for a tailored doc's exports (PDF/DOCX resume, PDF cover letter). */
  resumePdfUrl: (docId: number) => `/api/tailored/${docId}/resume.pdf`,
  resumeDocxUrl: (docId: number) => `/api/tailored/${docId}/resume.docx`,
  coverLetterPdfUrl: (docId: number) => `/api/tailored/${docId}/cover-letter.pdf`,

  // --- One-click pipeline: fetch my roles → screen → score → queue → tailor ---
  runPipeline: (opts: { refresh?: boolean; limit?: number; auto?: boolean } = {}) =>
    http<{ started: boolean; status: PipelineStatus }>("/api/pipeline/run", {
      method: "POST",
      body: JSON.stringify(opts),
    }),
  pipelineStatus: () => http<PipelineStatus>("/api/pipeline/status"),
  matches: (limit = 100) =>
    http<{ total: number; jobs: Job[] }>(`/api/matches?limit=${limit}`),

  stats: () => http<Stats>("/api/stats"),

  savedSearches: () => http<SavedSearch[]>("/api/saved-searches"),
  saveSearch: (name: string, query: Partial<Filters>) =>
    http<SavedSearch>("/api/saved-searches", {
      method: "POST",
      body: JSON.stringify({ name, query }),
    }),
  deleteSavedSearch: (id: number) =>
    http<{ ok: true }>(`/api/saved-searches/${id}`, { method: "DELETE" }),

  watchlist: () => http<WatchlistCompany[]>("/api/watchlist"),
  addWatchlist: (boardType: BoardType, slug: string, label: string) =>
    http<WatchlistCompany & { jobCount: number }>("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ boardType, slug, label }),
    }),
  deleteWatchlist: (id: number) =>
    http<{ ok: true }>(`/api/watchlist/${id}`, { method: "DELETE" }),

  // --- Phase 2: AI scoring + profile ---
  scoreJob: (id: number, force = false) =>
    http<{ match: JobMatch | null }>(`/api/jobs/${id}/score`, {
      method: "POST",
      body: JSON.stringify({ force }),
    }),
  getScore: (id: number) => http<{ match: JobMatch | null }>(`/api/jobs/${id}/score`),
  scoreBatch: (jobIds: number[]) =>
    http<{ scored: number; matches: JobMatch[] }>("/api/score/batch", {
      method: "POST",
      body: JSON.stringify({ jobIds }),
    }),
  getProfile: () => http<ProfileRow | null>("/api/profile"),
  saveProfile: (profile: Profile) =>
    http<ProfileRow>("/api/profile", { method: "PUT", body: JSON.stringify({ profile }) }),
  /** dryRun preview (LLM parse, no save) — or, with `merged`, the confirm
   *  path: persist the previewed merged profile exactly as approved (no
   *  second LLM parse). `parsed`/`current` are only present on the preview. */
  syncResume: (dryRun: boolean, merged?: Profile) =>
    http<{ parsed?: Profile; merged: Profile; current?: Profile | null; saved?: ProfileRow }>(
      "/api/profile/sync-resume",
      { method: "POST", body: JSON.stringify(merged ? { dryRun, merged } : { dryRun }) }
    ),

  // --- Phase 3: tailoring + answer bank ---
  tailor: (id: number) =>
    http<{ doc: TailoredDoc | null }>(`/api/jobs/${id}/tailor`, { method: "POST" }),
  getTailored: (id: number) => http<{ doc: TailoredDoc | null }>(`/api/jobs/${id}/tailor`),
  answers: () => http<AnswerBankRow[]>("/api/answers"),
  putAnswer: (key: string, body: { label?: string; value?: string }) =>
    http<AnswerBankRow>(`/api/answers/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteAnswer: (key: string) =>
    http<{ ok: true }>(`/api/answers/${encodeURIComponent(key)}`, { method: "DELETE" }),
  seedAnswers: () => http<{ added: number }>("/api/answers/seed", { method: "POST" }),
};

/** Shared helper for the AI score badge color (0..100). */
export function scoreColor(score: number): string {
  if (score >= 80) return "bg-emerald-100 text-emerald-800";
  if (score >= 60) return "bg-lime-100 text-lime-800";
  if (score >= 40) return "bg-amber-100 text-amber-800";
  return "bg-rose-100 text-rose-700";
}
