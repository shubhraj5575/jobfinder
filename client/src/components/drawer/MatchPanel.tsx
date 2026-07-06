import type { JobMatch } from "../../types";
import { ARCHETYPE_LABELS, type Archetype } from "../../types";
import { scoreColor } from "../../api";

export function MatchPanel({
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
