import { useEffect, useState } from "react";
import { api } from "../../api";
import type { Application, ApplyAttempt, Job, TailoredDoc } from "../../types";
import { atsFromUrl } from "../../lib/apply";

export function ApplyPanel({
  application,
  job,
  doc,
  onChanged,
}: {
  application: Application;
  job: Job;
  doc: TailoredDoc | null;
  onChanged: () => void;
}) {
  const [attempts, setAttempts] = useState<ApplyAttempt[]>([]);
  const [busy, setBusy] = useState(false);
  const ats = atsFromUrl(job.url);

  const load = async () => {
    setAttempts(await api.applyAttempts({ applicationId: application.id }));
  };

  useEffect(() => {
    load().catch(() => {});
  }, [application.id]);

  const create = async () => {
    setBusy(true);
    try {
      await api.createApplyAttempt(application.id, job.url);
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const approve = async (attempt: ApplyAttempt) => {
    await api.approveApplyAttempt(attempt.id);
    await load();
    onChanged();
  };

  const cancel = async (attempt: ApplyAttempt) => {
    await api.cancelApplyAttempt(attempt.id);
    await load();
    onChanged();
  };

  const latest = attempts[0] ?? null;

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-700">Apply</h4>
        {latest && (
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
            {latest.status}
          </span>
        )}
      </div>

      {ats ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            onClick={create}
            disabled={busy}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {busy ? "Queueing..." : "Auto-apply"}
          </button>
          <span className="text-xs text-slate-500">{ats}</span>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {doc && (
            <>
              <a
                href={api.resumePdfUrl(doc.id)}
                download
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Resume PDF
              </a>
              {doc.coverLetterMarkdown && (
                <a
                  href={api.coverLetterPdfUrl(doc.id)}
                  download
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cover letter
                </a>
              )}
            </>
          )}
          <a
            href={job.url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            Apply link
          </a>
        </div>
      )}

      {latest?.status === "needs_review" && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-2">
          {latest.screenshotPath && (
            <img
              src={api.applyAttemptScreenshotUrl(latest.id)}
              alt="Apply attempt screenshot"
              className="max-h-64 w-full rounded border border-slate-200 object-contain"
            />
          )}
          <div className="mt-2 flex gap-2">
            <button
              onClick={() => approve(latest)}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
            >
              Approve
            </button>
            <button
              onClick={() => cancel(latest)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {latest?.status === "needs_human" && (
        <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700">
          {latest.error ?? "Needs human review"}
        </p>
      )}
    </div>
  );
}
