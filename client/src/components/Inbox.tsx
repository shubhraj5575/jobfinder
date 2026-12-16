import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { ApplicationWithJob, EmailRow, EmailStatus } from "../types";
import { timeAgo } from "../lib/format";

const LABELS: Record<EmailRow["classification"], string> = {
  rejection: "Rejected",
  offer: "Offer",
  interview: "Interview",
  applied_confirmation: "Applied",
  other: "Other",
};

export default function Inbox({ showToast }: { showToast: (msg: string) => void }) {
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [emails, setEmails] = useState<EmailRow[]>([]);
  const [applications, setApplications] = useState<ApplicationWithJob[]>([]);
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [filter, setFilter] = useState<"review" | "all" | "rejection">("review");
  const [polling, setPolling] = useState(false);

  const load = async () => {
    const [statusRes, emailRows, appRows] = await Promise.all([
      api.emailStatus(),
      api.emails(filter),
      api.applications(),
    ]);
    setStatus(statusRes);
    setEmails(emailRows);
    setApplications(appRows);
  };

  useEffect(() => {
    load().catch(() => {});
  }, [filter]);

  const appById = useMemo(
    () => new Map(applications.map((app) => [app.id, app])),
    [applications]
  );

  const poll = async () => {
    setPolling(true);
    try {
      const res = await api.pollEmail();
      showToast(
        `Email poll: ${res.inserted} new, ${res.moved} moved, ${res.needsReview} review`
      );
      await load();
    } catch (e) {
      showToast(`Email poll failed: ${(e as Error).message}`);
    } finally {
      setPolling(false);
    }
  };

  const link = async (email: EmailRow, move: boolean) => {
    const applicationId = selected[email.id] ?? email.matchedApplicationId;
    if (!applicationId) return;
    await api.linkEmail(email.id, { applicationId, move });
    await load();
  };

  const dismiss = async (email: EmailRow) => {
    await api.dismissEmail(email.id);
    await load();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2">
        <span className="text-sm font-semibold text-slate-700">Inbox</span>
        {status && (
          <span className="text-xs text-slate-500">
            {status.counts.review} review · {status.counts.total} total
          </span>
        )}
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
          className="ml-auto rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
        >
          <option value="review">Review</option>
          <option value="all">All</option>
          <option value="rejection">Rejections</option>
        </select>
        <button
          onClick={poll}
          disabled={polling || !status?.configured}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {polling ? "Syncing…" : "Sync Gmail now"}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {status && (
          <p className="mb-4 text-sm text-slate-600">
            {status.configured
              ? `${status.dailyScheduled ? "Daily sync at 8:00 a.m. IST." : "Manual sync is available."} ${status.autoMove ? "Confident matches move to the appropriate board column." : "Updates wait for review."}`
              : "Gmail setup required. Add GMAIL_USER and GMAIL_APP_PASSWORD in the server environment."}
          </p>
        )}
        <div className="space-y-2">
          {emails.map((email) => {
            const matched = email.matchedApplicationId
              ? appById.get(email.matchedApplicationId)
              : null;
            const selectedId = selected[email.id] ?? email.matchedApplicationId ?? "";
            return (
              <div key={email.id} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                        {LABELS[email.classification]} · {Math.round(email.confidence * 100)}%
                      </span>
                      {matched && (
                        <span className="text-xs text-slate-500">
                          {matched.job.company} · {matched.job.title}
                        </span>
                      )}
                      <span className="ml-auto text-[11px] text-slate-400">
                        {timeAgo(email.receivedAt)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm font-medium text-slate-800">
                      {email.subject || "(no subject)"}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">{email.fromAddress}</p>
                    <details className="mt-2 text-xs text-slate-600">
                      <summary className="cursor-pointer">Read email</summary>
                      <p className="mt-2 whitespace-pre-wrap break-words">{email.bodyText}</p>
                    </details>
                  </div>
                  <div className="flex w-64 shrink-0 flex-col gap-2">
                    <select
                      value={selectedId}
                      onChange={(e) =>
                        setSelected((s) => ({ ...s, [email.id]: Number(e.target.value) }))
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                    >
                      <option value="">Select application</option>
                      {applications.map((app) => (
                        <option key={app.id} value={app.id}>
                          {app.job.company} · {app.job.title}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-1">
                      <button
                        onClick={() => link(email, false)}
                        disabled={!selectedId}
                        className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Link
                      </button>
                      <button
                        onClick={() => link(email, true)}
                        disabled={!selectedId}
                        className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                      >
                        Link + move
                      </button>
                      <button
                        onClick={() => dismiss(email)}
                        className="ml-auto rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {emails.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-400">
              No emails
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
