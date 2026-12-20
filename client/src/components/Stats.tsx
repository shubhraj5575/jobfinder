import { useEffect, useState } from "react";
import { api } from "../api";
import { timeAgo } from "../lib/format";
import type { ApplicationWithJob, EmailStatus, Job, Stats } from "../types";
import { STATUSES } from "../types";

const STAGE_BAR: Record<string, string> = {
  Saved: "bg-slate-400",
  Applied: "bg-blue-500",
  "In Process": "bg-amber-500",
  Interviewing: "bg-violet-500",
  Offer: "bg-emerald-500",
  Rejected: "bg-red-500",
};

export default function StatsPanel({ stats, applications, onSelect, onInbox }: {
  stats: Stats | null;
  applications: ApplicationWithJob[];
  onSelect: (job: Job) => void;
  onInbox: () => void;
}) {
  const [email, setEmail] = useState<EmailStatus | null>(null);
  useEffect(() => { api.emailStatus().then(setEmail).catch(() => {}); }, []);
  if (!stats) return <p className="p-6 text-sm text-slate-500">Loading dashboard…</p>;
  const rejected = applications.filter((application) => application.status === "Rejected");
  const lastSync = email?.sync.find((mailbox) => mailbox.mailbox === "INBOX")?.lastPolledAt;
  const maxStage = Math.max(1, ...STATUSES.map((s) => stats.byStatus[s] ?? 0));
  const maxDay = Math.max(1, ...stats.overTime.map((d) => d.n));

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <h2 className="mb-4 text-xl font-bold text-slate-900">Application dashboard</h2>
      <div className="grid max-w-3xl gap-4 sm:grid-cols-3">
        <Stat label="Tracked" value={stats.total} />
        <Stat label="Applied out" value={stats.appliedOut} />
        <Stat
          label="Response rate"
          value={`${Math.round(stats.responseRate * 100)}%`}
          sub={`${stats.responses} responses`}
        />
      </div>

      <section className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-700">Gmail sync</h3>
            <p className="mt-1 text-xs text-slate-500">
              {email && (lastSync ? `Last synced ${timeAgo(lastSync)}` : email.configured ? "Ready to sync" : "Setup required")}
              {email?.dailyScheduled && " · Daily at 8:00 a.m. IST"}
            </p>
          </div>
          <button onClick={onInbox} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">
            {email?.counts.review ? `Review ${email.counts.review} in Inbox` : "Open Inbox"}
          </button>
        </div>
      </section>

      <section className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-slate-700">Rejection feedback</h3>
        {rejected.length === 0 ? <p className="mt-3 text-sm text-slate-500">No rejected applications yet.</p> : (
          <ul className="mt-2 divide-y divide-slate-100">
            {rejected.map((application) => (
              <li key={application.id}>
                <button onClick={() => onSelect(application.job)} className="w-full rounded-lg py-3 text-left hover:bg-slate-50">
                  <span className="block text-sm font-medium text-slate-800">{application.job.company} · {application.job.title}</span>
                  <span className="mt-1 block whitespace-pre-wrap text-sm text-slate-600">{application.rejectionFeedback || "Add employer feedback"}</span>
                  {application.notes && <span className="mt-1 block line-clamp-2 text-xs text-slate-500">{application.notes}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-8 max-w-3xl rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="mb-4 text-sm font-semibold text-slate-700">Pipeline by stage</h3>
        <div className="space-y-2.5">
          {STATUSES.map((s) => {
            const n = stats.byStatus[s] ?? 0;
            return (
              <div key={s} className="flex items-center gap-3">
                <span className="w-24 text-sm text-slate-600">{s}</span>
                <div className="flex-1 rounded-full bg-slate-100">
                  <div
                    className={`h-5 rounded-full ${STAGE_BAR[s]}`}
                    style={{ width: `${(n / maxStage) * 100}%`, minWidth: n ? "1.5rem" : 0 }}
                  />
                </div>
                <span className="w-8 text-right text-sm font-medium text-slate-700">{n}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="mb-4 text-sm font-semibold text-slate-700">Applications over time</h3>
        {stats.overTime.length === 0 ? (
          <p className="text-sm text-slate-400">No applications submitted yet.</p>
        ) : (
          <div className="flex items-end gap-2 h-40">
            {stats.overTime.map((d) => (
              <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex w-full flex-1 items-end">
                  <div
                    className="w-full rounded-t bg-blue-500"
                    style={{ height: `${(d.n / maxDay) * 100}%` }}
                    title={`${d.date}: ${d.n}`}
                  />
                </div>
                <span className="text-[10px] text-slate-400">{d.date.slice(5)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: number | string; sub?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-3xl font-bold text-slate-900">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-400">{sub}</p>}
    </div>
  );
}
