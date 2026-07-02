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
import { STATUSES, ARCHETYPE_LABELS, type Archetype } from "../types";
import { api, scoreColor } from "../api";
import { timeAgo, formatSalary, SOURCE_LABELS } from "../lib/format";
import { cleanHtml } from "../lib/sanitize";
import {
  NEXT_STEP_PRESETS,
  eventChipLabel,
  googleCalendarUrl,
  isOverdue,
  isoToLocalInput,
} from "../lib/calendar";

interface Props {
  job: Job | null;
  application: Application | null;
  /** True when an LLM provider is configured — gates the AI affordances. */
  llmConfigured: boolean;
  onClose: () => void;
  onTrack: (job: Job) => void;
  onStatusChange: (status: ApplicationStatus) => void;
  /** Persist notes / next-step fields on the tracked application. */
  onUpdateApplication: (patch: ApplicationPatch) => void;
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard unavailable */
        }
      }}
      className="rounded border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
    >
      {done ? "Copied ✓" : label}
    </button>
  );
}

function MatchPanel({
  match,
  scoring,
  onScore,
}: {
  match: JobMatch | null;
  scoring: boolean;
  onScore: () => void;
}) {
  if (!match) {
    return (
      <button
        onClick={onScore}
        disabled={scoring}
        className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
      >
        {scoring ? "Scoring…" : "✨ Score match"}
      </button>
    );
  }
  const dims = match.dimensions ?? {};
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-sm font-bold ${scoreColor(match.matchScore)}`}>
          {match.matchScore}/100
        </span>
        {match.archetype && (
          <span className="rounded bg-white px-2 py-0.5 text-xs font-medium text-slate-600">
            {ARCHETYPE_LABELS[match.archetype as Archetype] ?? match.archetype}
          </span>
        )}
        <button
          onClick={onScore}
          disabled={scoring}
          className="ml-auto text-xs text-slate-400 hover:text-slate-700 disabled:opacity-60"
        >
          {scoring ? "…" : "Re-score"}
        </button>
      </div>
      {match.eligible === false && (
        <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700">
          ⛔ AI says you can't apply: {(match.eligibilityFlags ?? []).join("; ") || "requirements not met"}
        </p>
      )}
      {match.rationale && <p className="mt-2 text-sm text-slate-600">{match.rationale}</p>}
      <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
        {(["skills", "seniority", "domain", "location"] as const).map((k) => {
          const d = dims[k];
          if (!d) return null;
          return (
            <div key={k} className="flex items-center gap-1.5">
              <span className="w-16 capitalize text-slate-400">{k}</span>
              <span className={`rounded px-1 font-medium ${scoreColor(d.score)}`}>{d.score}</span>
              <span className="truncate text-slate-500" title={d.note}>
                {d.note}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TailorPanel({
  doc,
  tailoring,
  onTailor,
}: {
  doc: TailoredDoc | null;
  tailoring: boolean;
  onTailor: () => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-700">Tailored documents</h4>
        <button
          onClick={onTailor}
          disabled={tailoring}
          className="ml-auto rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-60"
        >
          {tailoring ? "Generating…" : doc ? "Regenerate" : "✨ Tailor resume + cover letter"}
        </button>
      </div>
      {doc && (
        <div className="mt-2 space-y-3">
          {doc.resumeMarkdown && (
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5">
                <span className="text-xs font-medium text-slate-500">Resume (markdown)</span>
                <span className="ml-auto">
                  <CopyButton text={doc.resumeMarkdown} />
                </span>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap px-3 py-2 text-xs text-slate-700">
                {doc.resumeMarkdown}
              </pre>
            </div>
          )}
          {doc.coverLetterMarkdown && (
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5">
                <span className="text-xs font-medium text-slate-500">Cover letter</span>
                <span className="ml-auto">
                  <CopyButton text={doc.coverLetterMarkdown} />
                </span>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap px-3 py-2 text-xs text-slate-700">
                {doc.coverLetterMarkdown}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Schedule the next step (interview/follow-up/deadline) + notes, with
 *  one-click Google Calendar and .ics export. */
function NextStepPanel({
  application,
  job,
  onUpdate,
}: {
  application: Application;
  job: Job;
  onUpdate: (patch: ApplicationPatch) => void;
}) {
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    setTitle(application.nextEventTitle ?? NEXT_STEP_PRESETS[application.status]);
    setWhen(application.nextEventAt ? isoToLocalInput(application.nextEventAt) : "");
    setNotes(application.notes ?? "");
  }, [application.id, application.nextEventAt, application.nextEventTitle, application.status]);

  const gcal = googleCalendarUrl({ ...application, job });
  const scheduled = application.nextEventAt;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-700">📅 Next step</h4>
        {scheduled && (
          <span
            className={`rounded px-1.5 py-0.5 text-xs font-medium ${
              isOverdue(scheduled) ? "bg-red-50 text-red-600" : "bg-amber-50 text-amber-700"
            }`}
          >
            {application.nextEventTitle ? `${application.nextEventTitle} · ` : ""}
            {eventChipLabel(scheduled)}
          </span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Interview, Follow up"
          className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <input
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <button
          onClick={() =>
            when &&
            onUpdate({
              nextEventAt: new Date(when).toISOString(),
              nextEventTitle: title.trim() || null,
            })
          }
          disabled={!when}
          className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {scheduled ? "Update" : "Schedule"}
        </button>
        {scheduled && (
          <button
            onClick={() => onUpdate({ nextEventAt: null, nextEventTitle: null })}
            className="text-xs text-slate-400 hover:text-red-500"
          >
            Clear
          </button>
        )}
      </div>

      {scheduled && (
        <div className="mt-2 flex items-center gap-2">
          {gcal && (
            <a
              href={gcal}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Add to Google Calendar ↗
            </a>
          )}
          <a
            href={api.icsUrl(application.id)}
            download
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Download .ics
          </a>
        </div>
      )}

      <div className="mt-3">
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            if (notes !== (application.notes ?? "")) onUpdate({ notes });
          }}
          placeholder="Notes (recruiter name, salary discussed, prep links…) — saved on click-away"
          rows={2}
          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
      </div>
    </div>
  );
}

function AnswerQuickCopy({ answers }: { answers: AnswerBankRow[] }) {
  const filled = answers.filter((a) => a.value);
  if (filled.length === 0) return null;
  return (
    <div>
      <h4 className="text-sm font-semibold text-slate-700">Answer bank — quick copy</h4>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {filled.map((a) => (
          <span
            key={a.key}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs"
          >
            <span className="text-slate-500">{a.label ?? a.key}:</span>
            <span className="max-w-[10rem] truncate font-medium text-slate-700">{a.value}</span>
            <CopyButton text={a.value!} label="⧉" />
          </span>
        ))}
      </div>
    </div>
  );
}

export default function JobDrawer({
  job,
  application,
  llmConfigured,
  onClose,
  onTrack,
  onStatusChange,
  onUpdateApplication,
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
            <div className="mb-5">
              <NextStepPanel application={application} job={job} onUpdate={onUpdateApplication} />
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
