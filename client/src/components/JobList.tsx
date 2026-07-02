import { useMemo, useState } from "react";
import type { Job } from "../types";
import { timeAgo, formatSalary, SOURCE_LABELS } from "../lib/format";
import { scoreColor } from "../api";
import { toText } from "../lib/sanitize";

interface Props {
  jobs: Job[];
  total: number;
  loading: boolean;
  trackedJobIds: Set<number>;
  selectedId: number | null;
  onSelect: (job: Job) => void;
  onTrack: (job: Job) => void;
  /** When true (a provider is configured), show the Match-score sort toggle. */
  scoringEnabled?: boolean;
}

const SOURCE_COLOR: Record<string, string> = {
  remotive: "bg-emerald-50 text-emerald-700",
  arbeitnow: "bg-indigo-50 text-indigo-700",
  adzuna: "bg-amber-50 text-amber-700",
  remoteok: "bg-rose-50 text-rose-700",
  jobicy: "bg-violet-50 text-violet-700",
  workingnomads: "bg-teal-50 text-teal-700",
  themuse: "bg-fuchsia-50 text-fuchsia-700",
  himalayas: "bg-sky-50 text-sky-700",
  weworkremotely: "bg-orange-50 text-orange-700",
  hackernews: "bg-orange-100 text-orange-800",
  greenhouse: "bg-green-50 text-green-700",
  ashby: "bg-slate-100 text-slate-700",
  lever: "bg-cyan-50 text-cyan-700",
};

function sourceClass(source: string): string {
  return SOURCE_COLOR[source] ?? "bg-slate-100 text-slate-600";
}

/** ⛔/⚠️ chip when the screeners doubt the user can apply; null when fine. */
export function EligibilityChip({ job }: { job: Job }) {
  if (job.match?.eligible === false) {
    return (
      <span
        title={(job.match.eligibilityFlags ?? []).join("; ") || "AI flagged as not eligible"}
        className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-700"
      >
        ⛔ Not eligible
      </span>
    );
  }
  if (job.eligibility === "blocked") {
    return (
      <span
        title={job.eligibilityReason ?? "Screened out"}
        className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-700"
      >
        ⛔ {job.eligibilityReason ?? "Screened out"}
      </span>
    );
  }
  if (job.eligibility === "review") {
    return (
      <span
        title={job.eligibilityReason ?? "Double-check the requirements"}
        className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700"
      >
        ⚠️ Check eligibility
      </span>
    );
  }
  return null;
}

function JobCard({
  job,
  tracked,
  selected,
  onSelect,
  onTrack,
}: {
  job: Job;
  tracked: boolean;
  selected: boolean;
  onSelect: () => void;
  onTrack: () => void;
}) {
  const salary = formatSalary(job);
  const alsoOn = (job.sources ?? []).filter((s) => s !== job.source);
  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer rounded-xl border bg-white p-4 transition hover:shadow-sm ${
        selected ? "border-blue-400 ring-1 ring-blue-200" : "border-slate-200"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {job.match && (
              <span
                title={job.match.rationale ?? "AI match score"}
                className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-bold ${scoreColor(
                  job.match.matchScore
                )}`}
              >
                {job.match.matchScore}
              </span>
            )}
            <h3 className="font-semibold text-slate-900 truncate">{job.title}</h3>
          </div>
          <p className="text-sm text-slate-600 truncate">{job.company}</p>
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onTrack();
          }}
          disabled={tracked}
          className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium ${
            tracked
              ? "bg-slate-100 text-slate-400"
              : "bg-slate-900 text-white hover:bg-slate-700"
          }`}
        >
          {tracked ? "Tracked" : "+ Track"}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        <span className={`rounded px-1.5 py-0.5 font-medium ${sourceClass(job.source)}`}>
          {SOURCE_LABELS[job.source] ?? job.source}
        </span>
        {alsoOn.length > 0 && (
          <span
            className="text-slate-400"
            title={`Same posting also found on: ${alsoOn
              .map((s) => SOURCE_LABELS[s] ?? s)
              .join(", ")}`}
          >
            +{alsoOn.length} {alsoOn.length === 1 ? "source" : "sources"}
          </span>
        )}
        {job.remote && (
          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">Remote</span>
        )}
        <EligibilityChip job={job} />
        {job.location && <span className="text-slate-500">📍 {job.location}</span>}
        {job.employmentType && <span className="text-slate-500">· {job.employmentType}</span>}
        {salary && <span className="rounded bg-green-50 px-1.5 py-0.5 text-green-700">{salary}</span>}
        {job.postedAt && <span className="ml-auto text-slate-400">{timeAgo(job.postedAt)}</span>}
      </div>

      {job.description && (
        <p className="mt-2 text-sm text-slate-500 line-clamp-2">{toText(job.description)}</p>
      )}
    </div>
  );
}

export default function JobList({
  jobs,
  total,
  loading,
  trackedJobIds,
  selectedId,
  onSelect,
  onTrack,
  scoringEnabled = false,
}: Props) {
  const [sortByScore, setSortByScore] = useState(false);
  const shown = useMemo(() => {
    if (!sortByScore) return jobs;
    return [...jobs].sort(
      (a, b) => (b.match?.matchScore ?? -1) - (a.match?.matchScore ?? -1)
    );
  }, [jobs, sortByScore]);

  return (
    <div className="flex-1 overflow-y-auto p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-slate-500">
          {loading ? "Searching…" : `${total.toLocaleString()} ${total === 1 ? "job" : "jobs"}`}
        </p>
        {scoringEnabled && (
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={sortByScore}
              onChange={(e) => setSortByScore(e.target.checked)}
              className="rounded border-slate-300"
            />
            Sort by match score
          </label>
        )}
      </div>

      {!loading && jobs.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-400">
          No jobs match these filters. Try “Refresh” to pull the latest, or loosen your filters.
        </div>
      )}

      <div className="grid gap-3">
        {shown.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            tracked={trackedJobIds.has(job.id)}
            selected={selectedId === job.id}
            onSelect={() => onSelect(job)}
            onTrack={() => onTrack(job)}
          />
        ))}
      </div>
    </div>
  );
}
