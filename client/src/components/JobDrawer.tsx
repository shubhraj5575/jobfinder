import type { Application, ApplicationStatus, Job } from "../types";
import { STATUSES } from "../types";
import { timeAgo, formatSalary, SOURCE_LABELS } from "../lib/format";
import { cleanHtml } from "../lib/sanitize";

interface Props {
  job: Job | null;
  application: Application | null;
  onClose: () => void;
  onTrack: (job: Job) => void;
  onStatusChange: (status: ApplicationStatus) => void;
}

export default function JobDrawer({ job, application, onClose, onTrack, onStatusChange }: Props) {
  if (!job) return null;
  const salary = formatSalary(job);

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} />
      <div className="relative z-10 flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 p-5">
          <div className="min-w-0 pr-4">
            <h2 className="text-lg font-bold text-slate-900">{job.title}</h2>
            <p className="text-slate-600">{job.company}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {(job.sources?.length ? job.sources : [job.source]).map((s) => (
                <span
                  key={s}
                  className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600"
                >
                  {SOURCE_LABELS[s] ?? s}
                </span>
              ))}
              {job.remote && (
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">Remote</span>
              )}
              {job.location && <span>📍 {job.location}</span>}
              {job.employmentType && <span>· {job.employmentType}</span>}
              {job.postedAt && <span>· {timeAgo(job.postedAt)}</span>}
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-slate-200 p-4">
          <a
            href={job.url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-500"
          >
            Open & apply ↗
          </a>
          {application ? (
            <select
              value={application.status}
              onChange={(e) => onStatusChange(e.target.value as ApplicationStatus)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          ) : (
            <button
              onClick={() => onTrack(job)}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              + Track
            </button>
          )}
          <button
            disabled
            title="Coming in v2 — AI resume + cover letter tailoring"
            className="ml-auto rounded-lg border border-dashed border-slate-300 px-3.5 py-2 text-sm text-slate-400"
          >
            ✨ Tailor (v2)
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {(salary || !!job.tags.length || job.category) && (
            <div className="mb-4 flex flex-wrap gap-1.5">
              {salary && (
                <span className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700">
                  {salary}
                </span>
              )}
              {job.category && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                  {job.category}
                </span>
              )}
              {job.tags.map((t) => (
                <span key={t} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                  {t}
                </span>
              ))}
            </div>
          )}
          <div
            className="job-desc"
            dangerouslySetInnerHTML={{ __html: cleanHtml(job.description) }}
          />
        </div>
      </div>
    </div>
  );
}
