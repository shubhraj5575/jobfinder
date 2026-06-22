import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { BoardType, WatchlistCompany } from "../types";

const BOARD_OPTIONS: { value: BoardType; label: string; example: string; pattern: string }[] = [
  { value: "greenhouse", label: "Greenhouse", example: "stripe", pattern: "boards.greenhouse.io/<slug>" },
  { value: "ashby", label: "Ashby", example: "openai", pattern: "jobs.ashbyhq.com/<slug>" },
  { value: "lever", label: "Lever", example: "matchgroup", pattern: "jobs.lever.co/<slug>" },
];

interface Props {
  /** Called after the watchlist changes so the parent can refresh meta/registry. */
  onChanged?: () => void;
  showToast: (msg: string) => void;
}

export default function Companies({ onChanged, showToast }: Props) {
  const [rows, setRows] = useState<WatchlistCompany[]>([]);
  const [boardType, setBoardType] = useState<BoardType>("greenhouse");
  const [slug, setSlug] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api.watchlist().then(setRows).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const selected = BOARD_OPTIONS.find((o) => o.value === boardType)!;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const s = slug.trim();
    if (!s) return;
    setBusy(true);
    try {
      const r = await api.addWatchlist(boardType, s, label.trim());
      showToast(
        `Added ${r.label ?? r.slug} — ${r.jobCount} open ${
          r.jobCount === 1 ? "role" : "roles"
        }. Hit ↻ Refresh to pull them in.`
      );
      setSlug("");
      setLabel("");
      await load();
      onChanged?.();
    } catch (err) {
      showToast(`Couldn't add board: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    await api.deleteWatchlist(id);
    await load();
    onChanged?.();
  };

  return (
    <div className="mx-auto w-full max-w-2xl overflow-y-auto p-6">
      <h2 className="text-lg font-bold text-slate-900">Followed companies</h2>
      <p className="mt-1 text-sm text-slate-500">
        Pull jobs straight from a company’s ATS board (Greenhouse, Ashby, Lever). After adding a
        board, click <span className="font-medium text-slate-700">↻ Refresh</span> to fetch its roles.
      </p>

      <form
        onSubmit={add}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[8rem_1fr]">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Board
            <select
              value={boardType}
              onChange={(e) => setBoardType(e.target.value as BoardType)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
            >
              {BOARD_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Slug
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder={`e.g. ${selected.example}`}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
            <span className="text-[11px] font-normal text-slate-400">
              The token in {selected.pattern}
            </span>
          </label>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Display name (optional)
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Stripe"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !slug.trim()}
            className="self-end rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
          >
            {busy ? "Checking…" : "+ Add board"}
          </button>
        </div>
      </form>

      <div className="mt-5">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
          Watching ({rows.length})
        </p>
        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">
            No companies yet. Add a Greenhouse, Ashby, or Lever slug above.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium capitalize text-slate-600">
                  {r.boardType}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-800">
                    {r.label || r.slug}
                  </p>
                  {r.label && <p className="truncate text-xs text-slate-400">{r.slug}</p>}
                </div>
                <button
                  onClick={() => remove(r.id)}
                  className="ml-auto rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
