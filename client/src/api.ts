import type {
  ApplicationStatus,
  ApplicationWithJob,
  Application,
  BoardType,
  Filters,
  Job,
  Meta,
  RefreshResult,
  SavedSearch,
  Stats,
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
  job: (id: number) => http<{ job: Job; application: Application | null }>(`/api/jobs/${id}`),
  refresh: () => http<RefreshResult>("/api/refresh", { method: "POST" }),

  applications: () => http<ApplicationWithJob[]>("/api/applications"),
  track: (jobId: number, status: ApplicationStatus = "Saved") =>
    http<Application>("/api/applications", {
      method: "POST",
      body: JSON.stringify({ jobId, status }),
    }),
  updateApplication: (id: number, patch: { status?: ApplicationStatus; notes?: string }) =>
    http<Application>(`/api/applications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteApplication: (id: number) =>
    http<{ ok: true }>(`/api/applications/${id}`, { method: "DELETE" }),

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
};
