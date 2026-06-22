import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { AnswerBankRow } from "../types";

interface Props {
  showToast: (msg: string) => void;
}

export default function AnswerBank({ showToast }: Props) {
  const [rows, setRows] = useState<AnswerBankRow[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");

  const load = () =>
    api.answers().then((r) => {
      setRows(r);
      setDraft(Object.fromEntries(r.map((a) => [a.key, a.value ?? ""])));
    }).catch(() => {});

  useEffect(() => {
    api.answers().then((r) => {
      if (r.length === 0) return api.seedAnswers().then(load);
      setRows(r);
      setDraft(Object.fromEntries(r.map((a) => [a.key, a.value ?? ""])));
    }).catch(() => {});
  }, []);

  const saveRow = async (key: string) => {
    await api.putAnswer(key, { value: draft[key] ?? "" });
    showToast("Answer saved");
    load();
  };

  const remove = async (key: string) => {
    await api.deleteAnswer(key);
    load();
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const key = newKey.trim().toLowerCase().replace(/\s+/g, "_");
    if (!key) return;
    await api.putAnswer(key, { label: newLabel.trim() || newKey.trim(), value: "" });
    setNewKey("");
    setNewLabel("");
    load();
  };

  return (
    <div className="mx-auto w-full max-w-2xl overflow-y-auto p-6">
      <h2 className="text-lg font-bold text-slate-900">Answer bank</h2>
      <p className="mt-1 text-sm text-slate-500">
        Canonical answers to common application questions. Fill them once, then quick-copy from a
        job's drawer while you apply. Nothing is ever submitted automatically.
      </p>

      <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {rows.map((a) => (
          <li key={a.key} className="flex items-center gap-3 px-4 py-3">
            <div className="w-40 shrink-0">
              <p className="text-sm font-medium text-slate-700">{a.label ?? a.key}</p>
              <p className="font-mono text-[11px] text-slate-400">{a.key}</p>
            </div>
            <input
              value={draft[a.key] ?? ""}
              onChange={(e) => setDraft({ ...draft, [a.key]: e.target.value })}
              placeholder="your answer…"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
            <button
              onClick={() => saveRow(a.key)}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              Save
            </button>
            <button
              onClick={() => remove(a.key)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
            >
              ✕
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={add} className="mt-4 flex items-end gap-2">
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-500">
          New question (label)
          <input
            value={newLabel}
            onChange={(e) => {
              setNewLabel(e.target.value);
              if (!newKey) setNewKey(e.target.value);
            }}
            placeholder="e.g. LinkedIn URL"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
        </label>
        <button
          type="submit"
          disabled={!newLabel.trim()}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          + Add
        </button>
      </form>
    </div>
  );
}
