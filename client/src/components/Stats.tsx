import type { Stats } from "../types";
import { STATUSES } from "../types";

const STAGE_BAR: Record<string, string> = {
  Saved: "bg-slate-400",
  Applied: "bg-blue-500",
  Interviewing: "bg-violet-500",
  Offer: "bg-emerald-500",
  Rejected: "bg-red-500",
};

export default function StatsPanel({ stats }: { stats: Stats | null }) {
  if (!stats) return null;
  const maxStage = Math.max(1, ...STATUSES.map((s) => stats.byStatus[s] ?? 0));
  const maxDay = Math.max(1, ...stats.overTime.map((d) => d.n));

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-3">
        <Stat label="Tracked" value={stats.total} />
        <Stat label="Applied out" value={stats.appliedOut} />
        <Stat
          label="Response rate"
          value={`${Math.round(stats.responseRate * 100)}%`}
          sub={`${stats.responses} responses`}
        />
      </div>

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
