import { useEffect, useState } from "react";
import type {
  AnswerBankRow,
  Application,
  ApplicationPatch,
  ApplicationStatus,
  Job,
  JobMatch,
  TailoredDoc,
} from "../types";
import { STATUSES } from "../types";
import { api } from "../api";
import { timeAgo, formatSalary, SOURCE_LABELS } from "../lib/format";
import { cleanHtml } from "../lib/sanitize";
import { MatchPanel } from "./drawer/MatchPanel";
import { TailorPanel } from "./drawer/TailorPanel";
import { EventsPanel } from "./drawer/EventsPanel";
import { AnswerQuickCopy } from "./drawer/AnswerQuickCopy";
import { NotesPanel } from "./drawer/NotesPanel";
import { ApplyPanel } from "./drawer/ApplyPanel";

interface Props {
  job: Job | null;
  application: Application | null;
  /** True when an LLM provider is configured — gates the AI affordances. */
  llmConfigured: boolean;
  onClose: () => void;
  onTrack: (job: Job) => void;
  onStatusChange: (status: ApplicationStatus) => void;
  /** Persist notes / next-step fields on the tracked application. */
  onUpdateApplication: (patch: ApplicationPatch) => Promise<void> | void;
  onApplicationChanged: () => void;
}

export default function JobDrawer({
  job,
  application,
  llmConfigured,
  onClose,
  onTrack,
  onStatusChange,
  onUpdateApplication,
  onApplicationChanged,
}: Props) {
  const [match, setMatch] = useState<JobMatch | null>(null);
  const [scoring, setScoring] = useState(false);
  const [doc, setDoc] = useState<TailoredDoc | null>(null);
  const [tailoring, setTailoring] = useState(false);
  const [answers, setAnswers] = useState<AnswerBankRow[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!job) return;
    setMatch(job.match ?? null);
    setDoc(null);
    setErr(null);
    api.getTailored(job.id).then((r) => setDoc(r.doc)).catch(() => {});
  }, [job?.id, job?.match]);

  useEffect(() => {
    if (llmConfigured) api.answers().then(setAnswers).catch(() => {});
  }, [llmConfigured]);

  if (!job) return null;
  const salary = formatSalary(job);

  const score = async () => {
    setScoring(true);
    setErr(null);
    try {
      const r = await api.scoreJob(job.id, Boolean(match));
      setMatch(r.match);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setScoring(false);
    }
  };

  const tailor = async () => {
    setTailoring(true);
    setErr(null);
    try {
      const r = await api.tailor(job.id);
      setDoc(r.doc);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setTailoring(false);
    }
  };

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
            Open &amp; apply ↗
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
          <span className="ml-auto text-[11px] text-slate-400">We never auto-submit</span>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {job.eligibility === "blocked" && (
            <p className="mb-4 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              ⛔ Screened out — {job.eligibilityReason ?? "you don't meet a hard requirement"}. Not
              worth your time or API quota.
            </p>
          )}
          {job.eligibility === "review" && (
            <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700">
              ⚠️ Double-check before applying — {job.eligibilityReason ?? "requirements are ambiguous"}.
            </p>
          )}
          {application && (
            <div className="mb-5 space-y-4">
              <NotesPanel key={application.id} application={application} onSave={onUpdateApplication} />
              <EventsPanel
                application={application}
                job={job}
                onUpdate={onUpdateApplication}
                onChanged={onApplicationChanged}
              />
              <ApplyPanel
                application={application}
                job={job}
                doc={doc}
                onChanged={onApplicationChanged}
              />
            </div>
          )}

          {/* AI panel — hidden entirely when no provider is configured */}
          {llmConfigured ? (
            <div className="mb-5 space-y-4">
              {err && (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</p>
              )}
              <MatchPanel match={match} scoring={scoring} onScore={score} />
              <TailorPanel doc={doc} tailoring={tailoring} onTailor={tailor} />
              <AnswerQuickCopy answers={answers} />
            </div>
          ) : (
            <p className="mb-5 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-400">
              Set <code className="font-mono">GEMINI_API_KEY</code> to enable AI match-scoring and
              resume tailoring.
            </p>
          )}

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
