import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import {
  DEFAULT_FILTERS,
  EMPTY_FILTERS,
  type ApplicationPatch,
  type ApplicationStatus,
  type ApplicationWithJob,
  type Filters,
  type Job,
  type Meta,
  type PipelineStatus,
  type RefreshResult,
  type SavedSearch,
  type Stats,
} from "./types";
import FiltersPanel from "./components/Filters";
import JobList from "./components/JobList";
import JobDrawer from "./components/JobDrawer";
import Board from "./components/Board";
import StatsPanel from "./components/Stats";
import Companies from "./components/Companies";
import ProfileEditor from "./components/ProfileEditor";
import AnswerBank from "./components/AnswerBank";
import Matches from "./components/Matches";
import TrackingCalendar from "./components/TrackingCalendar";
import Inbox from "./components/Inbox";
import Referrals from "./components/Referrals";

type View =
  | "search"
  | "matches"
  | "board"
  | "referrals"
  | "stats"
  | "companies"
  | "profile"
  | "answers"
  | "calendar"
  | "settings";

export default function App() {
  const [view, setView] = useState<View>("search");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [applications, setApplications] = useState<ApplicationWithJob[]>([]);
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [selected, setSelected] = useState<Job | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<PipelineStatus | null>(null);
  const [matchesReload, setMatchesReload] = useState(0);
  const [searchReload, setSearchReload] = useState(0);
  const [applyReviewCount, setApplyReviewCount] = useState(0);

  const pipelineRunning = pipeline?.running ?? false;

  const trackedJobIds = useMemo(
    () => new Set(applications.map((a) => a.jobId)),
    [applications]
  );

  const loadMeta = useCallback(() => api.meta().then(setMeta).catch(() => {}), []);
  const loadApplications = useCallback(
    () => api.applications().then(setApplications).catch(() => {}),
    []
  );
  const loadSaved = useCallback(
    () => api.savedSearches().then(setSavedSearches).catch(() => {}),
    []
  );
  const loadStats = useCallback(() => api.stats().then(setStats).catch(() => {}), []);
  const loadApplyReviewCount = useCallback(async () => {
    const [review, human] = await Promise.all([
      api.applyAttempts({ status: "needs_review" }),
      api.applyAttempts({ status: "needs_human" }),
    ]);
    setApplyReviewCount(review.length + human.length);
  }, []);

  // Initial load (pipeline status too — resume the banner if a run is active).
  useEffect(() => {
    loadMeta();
    loadApplications();
    loadSaved();
    loadApplyReviewCount();
    api.pipelineStatus().then(setPipeline).catch(() => {});
  }, [loadMeta, loadApplications, loadSaved, loadApplyReviewCount]);

  // Debounced search whenever filters change (searchReload = post-pipeline refetch).
  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => {
      api
        .search(filters)
        .then((r) => {
          setJobs(r.jobs);
          setTotal(r.total);
        })
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [filters, searchReload]);

  // Poll pipeline progress while a run is active; fire completion actions once.
  useEffect(() => {
    if (!pipelineRunning) return;
    const t = setInterval(async () => {
      try {
        const s = await api.pipelineStatus();
        setPipeline(s);
        if (!s.running) {
          if (s.stage === "error") {
            showToast(`Pipeline failed: ${s.error}`);
          } else {
            const fetched = s.refresh?.totalUpserted;
            const parts = [
              fetched != null ? `${fetched} fetched` : "",
              `${s.scored} scored`,
              s.screenedOut ? `${s.screenedOut} screened out` : "",
              s.queued ? `${s.queued} queued to apply` : "",
              s.tailored ? `${s.tailored} tailored` : "",
            ].filter(Boolean);
            showToast(`⚡ Pipeline done — ${parts.join(", ")}${s.warning ? ` · ${s.warning}` : ""}`);
            if (s.queued > 0) setView("board");
            else if (s.scored > 0) setView("matches");
          }
          setMatchesReload((k) => k + 1);
          setSearchReload((k) => k + 1);
          loadMeta();
          loadApplications();
          loadApplyReviewCount();
        }
      } catch {
        /* transient poll failure — keep trying */
      }
    }, 2000);
    return () => clearInterval(t);
  }, [pipelineRunning, loadMeta, loadApplications, loadApplyReviewCount]);

  // Slow idle poll so cron-triggered pipeline runs still surface in the banner.
  useEffect(() => {
    if (pipelineRunning) return;
    const t = setInterval(() => {
      api.pipelineStatus().then(setPipeline).catch(() => {});
    }, 30_000);
    return () => clearInterval(t);
  }, [pipelineRunning]);

  const handleRunPipeline = async (opts: { refresh?: boolean } = {}) => {
    try {
      const r = await api.runPipeline(opts);
      setPipeline(r.status);
    } catch (e) {
      showToast(`Pipeline: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    if (view === "stats") {
      loadStats();
      loadApplications();
    }
    if (view === "board" || view === "calendar" || view === "referrals") {
      loadApplications();
      loadApplyReviewCount();
    }
  }, [view, loadStats, loadApplications, loadApplyReviewCount]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const patchFilters = (patch: Partial<Filters>) =>
    setFilters((f) => ({ ...f, ...patch }));

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const r: RefreshResult = await api.refresh();
      const summary = r.sources
        .map((s) => `${s.label}: ${s.status === "ok" ? `${s.count}` : s.status}`)
        .join("  ·  ");
      showToast(`Refreshed — ${summary}`);
      await Promise.all([loadMeta(), loadApplications()]);
      const res = await api.search(filters);
      setJobs(res.jobs);
      setTotal(res.total);
    } catch (e) {
      showToast(`Refresh failed: ${(e as Error).message}`);
    } finally {
      setRefreshing(false);
    }
  };

  const handleTrack = async (job: Job) => {
    await api.track(job.id);
    await loadApplications();
  };

  const handleUpdateApplication = async (appId: number, patch: ApplicationPatch) => {
    const updated = await api.updateApplication(appId, patch);
    setApplications((apps) => apps.map((a) => (a.id === appId ? { ...a, ...updated } : a)));
    loadApplications();
    if (view === "stats") loadStats();
  };

  const handleStatusChange = (appId: number, status: ApplicationStatus) =>
    handleUpdateApplication(appId, { status });

  const handleDrawerStatus = async (status: ApplicationStatus) => {
    const app = applications.find((a) => a.jobId === selected?.id);
    if (app) await handleStatusChange(app.id, status);
  };

  const handleDrawerPatch = async (patch: ApplicationPatch) => {
    const app = applications.find((a) => a.jobId === selected?.id);
    if (app) await handleUpdateApplication(app.id, patch);
  };

  const handleDelete = async (appId: number) => {
    setApplications((apps) => apps.filter((a) => a.id !== appId));
    await api.deleteApplication(appId);
    loadApplications();
  };

  const handleSaveSearch = async () => {
    const name = prompt("Name this search:");
    if (!name) return;
    await api.saveSearch(name, filters);
    loadSaved();
  };

  const selectedApp = useMemo(
    () => applications.find((a) => a.jobId === selected?.id) ?? null,
    [applications, selected]
  );

  const trackedCount = applications.length;

  return (
    <div className="flex h-full flex-col">
      <Header
        view={view}
        setView={setView}
        keyword={filters.q}
        onKeyword={(q) => patchFilters({ q })}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        onRunPipeline={() => handleRunPipeline()}
        pipeline={pipeline}
        registry={meta?.registry ?? []}
        trackedCount={trackedCount}
      />

      {pipelineRunning && <PipelineBanner status={pipeline!} />}

      <div className="flex min-h-0 flex-1">
        {view === "search" && (
          <FiltersPanel
            meta={meta}
            filters={filters}
            onChange={patchFilters}
            onReset={() => setFilters(DEFAULT_FILTERS)}
          />
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <SubNavigation view={view} setView={setView} />
          {view === "search" && (
            <>
              <SavedSearchBar
                saved={savedSearches}
                onApply={(q) => setFilters({ ...EMPTY_FILTERS, ...q })}
                onSave={handleSaveSearch}
                onDelete={async (id) => {
                  await api.deleteSavedSearch(id);
                  loadSaved();
                }}
              />
              <JobList
                jobs={jobs}
                total={total}
                loading={loading}
                trackedJobIds={trackedJobIds}
                selectedId={selected?.id ?? null}
                onSelect={setSelected}
                onTrack={handleTrack}
                scoringEnabled={meta?.llm?.configured ?? false}
              />
            </>
          )}
          {view === "matches" && (
            <Matches
              trackedJobIds={trackedJobIds}
              selectedId={selected?.id ?? null}
              onSelect={setSelected}
              onTrack={handleTrack}
              reloadKey={matchesReload}
              pipelineRunning={pipelineRunning}
              onRunPipeline={() => handleRunPipeline()}
              onScoreMore={() => handleRunPipeline({ refresh: false })}
            />
          )}
          {view === "board" && (
            <Board
              applications={applications}
              onMove={handleStatusChange}
              onSelect={setSelected}
              onDelete={handleDelete}
              applyReviewCount={applyReviewCount}
            />
          )}
          {view === "referrals" && <Referrals applications={applications} onOpen={(app) => setSelected(app.job)} />}
          {view === "stats" && <StatsPanel stats={stats} applications={applications} onSelect={setSelected} onInbox={() => setView("settings")} />}
          {view === "calendar" && <TrackingCalendar applications={applications} onSelect={setSelected} />}
          {view === "settings" && <Inbox showToast={showToast} />}
          {view === "companies" && (
            <Companies onChanged={loadMeta} showToast={showToast} />
          )}
          {view === "profile" && (
            <ProfileEditor showToast={showToast} onSaved={loadMeta} />
          )}
          {view === "answers" && <AnswerBank showToast={showToast} />}
        </main>
      </div>

      <JobDrawer
        job={selected}
        application={selectedApp}
        llmConfigured={meta?.llm?.configured ?? false}
        onClose={() => setSelected(null)}
        onTrack={handleTrack}
        onStatusChange={handleDrawerStatus}
        onUpdateApplication={handleDrawerPatch}
        onApplicationChanged={() => {
          loadApplications();
          loadApplyReviewCount();
        }}
      />

      {toast && (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

/** Slim live-progress strip shown under the header while the pipeline runs. */
function PipelineBanner({ status }: { status: PipelineStatus }) {
  const label =
    status.stage === "refresh"
      ? "Fetching your target-role jobs from all sources…"
      : status.stage === "queue"
        ? "Queueing eligible high-scorers onto your board…"
        : status.stage === "tailor"
          ? `Tailoring resume + cover letter… ${status.tailored}/${status.toTailor}`
          : status.toScore > 0
            ? `Scoring against your resume… ${status.scored}/${status.toScore}`
            : "Screening eligibility & selecting your role-matching jobs…";
  return (
    <div className="flex items-center gap-2 border-b border-blue-100 bg-blue-50 px-5 py-1.5 text-xs text-blue-700">
      <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500" />
      <span>⚡ Pipeline running — {label}</span>
      {status.candidates > 0 && (
        <span className="text-blue-400">
          ({status.candidates} eligible in pool
          {status.screenedOut ? `, ${status.screenedOut} screened out` : ""})
        </span>
      )}
    </div>
  );
}

function Header({
  view,
  setView,
  keyword,
  onKeyword,
  onRefresh,
  refreshing,
  onRunPipeline,
  pipeline,
  registry,
  trackedCount,
}: {
  view: View;
  setView: (v: View) => void;
  keyword: string;
  onKeyword: (q: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  onRunPipeline: () => void;
  pipeline: PipelineStatus | null;
  registry: Meta["registry"];
  trackedCount: number;
}) {
  const running = pipeline?.running ?? false;
  const tabs: { key: View; label: string; views: View[] }[] = [
    { key: "search", label: "Find Jobs", views: ["search", "companies"] },
    { key: "matches", label: "✨ Matches", views: ["matches"] },
    { key: "board", label: `Tracking${trackedCount ? ` (${trackedCount})` : ""}`, views: ["board", "calendar", "stats", "referrals"] },
    { key: "profile", label: "Profile", views: ["profile", "answers"] },
    { key: "settings", label: "Settings", views: ["settings"] },
  ];
  return (
    <header className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-white px-5 py-3">
      <div className="flex items-center gap-2">
        <span className="text-lg font-bold text-slate-900">Job&nbsp;Finder</span>
      </div>

      <nav className="flex gap-1 rounded-lg bg-slate-100 p-0.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setView(t.key)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${
              t.views.includes(view) ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {view === "search" && (
        <input
          type="search"
          value={keyword}
          onChange={(e) => onKeyword(e.target.value)}
          placeholder="Search title, company, description…"
          className="mx-2 flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
        />
      )}
      <div className="ml-auto flex items-center gap-3">
        <div className="hidden items-center gap-1.5 text-xs text-slate-400 sm:flex">
          {registry.map((r) => (
            <span
              key={r.name}
              title={r.enabled ? "active" : "needs API key"}
              className={`inline-block h-2 w-2 rounded-full ${
                r.enabled ? "bg-emerald-400" : "bg-slate-300"
              }`}
            />
          ))}
        </div>
        <button
          onClick={onRefresh}
          disabled={refreshing || running}
          title="Fetch all sources only (no AI scoring)"
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60"
        >
          {refreshing ? "…" : "↻"}
        </button>
        <button
          onClick={onRunPipeline}
          disabled={running || refreshing}
          title="Fetch your target-role jobs, screen eligibility, AI-score vs your resume, then auto-queue + tailor the best eligible ones"
          className="rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
        >
          {running ? "Pipeline running…" : "⚡ Run pipeline"}
        </button>
      </div>
    </header>
  );
}

function SubNavigation({ view, setView }: { view: View; setView: (view: View) => void }) {
  const groups: { views: View[]; tabs: { key: View; label: string }[] }[] = [
    { views: ["search", "companies"], tabs: [{ key: "search", label: "Search" }, { key: "companies", label: "Companies" }] },
    { views: ["board", "calendar", "stats", "referrals"], tabs: [{ key: "board", label: "Board" }, { key: "referrals", label: "Referrals" }, { key: "calendar", label: "Calendar" }, { key: "stats", label: "Dashboard" }] },
    { views: ["profile", "answers"], tabs: [{ key: "profile", label: "Profile" }, { key: "answers", label: "Answers" }] },
  ];
  const group = groups.find((item) => item.views.includes(view));
  if (!group) return null;
  return (
    <nav aria-label="Section navigation" className="flex gap-1 border-b border-slate-200 bg-white px-4 pt-2">
      {group.tabs.map((tab) => (
        <button key={tab.key} onClick={() => setView(tab.key)} aria-current={view === tab.key ? "page" : undefined}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${view === tab.key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

function SavedSearchBar({
  saved,
  onApply,
  onSave,
  onDelete,
}: {
  saved: SavedSearch[];
  onApply: (q: Partial<Filters>) => void;
  onSave: () => void;
  onDelete: (id: number) => void;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
      <span className="text-xs font-medium text-slate-400">Saved:</span>
      {saved.length === 0 && <span className="text-xs text-slate-400">none yet</span>}
      {saved.map((s) => (
        <span
          key={s.id}
          className="group inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600"
        >
          <button onClick={() => onApply(s.query)} className="hover:text-slate-900">
            {s.name}
          </button>
          <button
            onClick={() => onDelete(s.id)}
            className="text-slate-300 hover:text-red-500"
            aria-label="Delete saved search"
          >
            ✕
          </button>
        </span>
      ))}
      <button
        onClick={onSave}
        className="ml-auto rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-white"
      >
        + Save current
      </button>
    </div>
  );
}
