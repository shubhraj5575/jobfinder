import type { ReactNode } from "react";
import type { Filters, Meta } from "../types";
import { SOURCE_LABELS } from "../lib/format";

interface Props {
  meta: Meta | null;
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
  onReset: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">
        {title}
      </h3>
      {children}
    </div>
  );
}

export default function FiltersPanel({ meta, filters, onChange, onReset }: Props) {
  const toggleArr = (key: "sources" | "tags", value: string) => {
    const set = new Set(filters[key]);
    set.has(value) ? set.delete(value) : set.add(value);
    onChange({ [key]: [...set] } as Partial<Filters>);
  };

  return (
    <aside className="w-64 shrink-0 border-r border-slate-200 bg-white p-4 overflow-y-auto">
      <div className="flex items-center justify-between mb-4">
        <span className="text-sm font-semibold text-slate-700">Filters</span>
        <button
          onClick={onReset}
          className="text-xs text-slate-400 hover:text-slate-700"
        >
          Reset
        </button>
      </div>

      <Section title="Source">
        <div className="space-y-1.5">
          {(meta?.sources ?? []).map((s) => (
            <label key={s.source} className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300"
                checked={filters.sources.includes(s.source)}
                onChange={() => toggleArr("sources", s.source)}
              />
              <span className="text-slate-700">{SOURCE_LABELS[s.source] ?? s.source}</span>
              <span className="ml-auto text-xs text-slate-400">{s.n}</span>
            </label>
          ))}
          {!meta?.sources?.length && <p className="text-xs text-slate-400">No jobs yet.</p>}
        </div>
      </Section>

      <Section title="Remote">
        <div className="flex rounded-lg border border-slate-200 overflow-hidden text-sm">
          {([
            ["any", "Any"],
            ["true", "Remote"],
            ["false", "Onsite"],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              onClick={() => onChange({ remote: val })}
              className={`flex-1 px-2 py-1.5 ${
                filters.remote === val
                  ? "bg-slate-800 text-white"
                  : "bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Date posted">
        <select
          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
          value={filters.since}
          onChange={(e) => onChange({ since: e.target.value })}
        >
          <option value="">Any time</option>
          <option value="1">Past 24 hours</option>
          <option value="3">Past 3 days</option>
          <option value="7">Past week</option>
          <option value="30">Past month</option>
        </select>
      </Section>

      <Section title="Employment type">
        <select
          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
          value={filters.employmentType}
          onChange={(e) => onChange({ employmentType: e.target.value })}
        >
          <option value="">Any</option>
          {(meta?.employmentTypes ?? []).map((t) => (
            <option key={t.employmentType} value={t.employmentType}>
              {t.employmentType} ({t.n})
            </option>
          ))}
        </select>
      </Section>

      {!!meta?.categories?.length && (
        <Section title="Category">
          <select
            className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            value={filters.category}
            onChange={(e) => onChange({ category: e.target.value })}
          >
            <option value="">Any</option>
            {meta.categories.map((c) => (
              <option key={c.category} value={c.category}>
                {c.category} ({c.n})
              </option>
            ))}
          </select>
        </Section>
      )}

      <Section title="Location contains">
        <input
          type="text"
          placeholder="e.g. Europe, Berlin"
          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
          value={filters.location}
          onChange={(e) => onChange({ location: e.target.value })}
        />
      </Section>

      <Section title="Salary">
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="rounded border-slate-300"
            checked={filters.hasSalary}
            onChange={(e) => onChange({ hasSalary: e.target.checked })}
          />
          <span className="text-slate-700">Only with salary</span>
        </label>
      </Section>

      {!!meta?.tags?.length && (
        <Section title="Skills / tags">
          <div className="flex flex-wrap gap-1.5">
            {meta.tags.slice(0, 24).map((t) => {
              const active = filters.tags.includes(t.tag);
              return (
                <button
                  key={t.tag}
                  onClick={() => toggleArr("tags", t.tag)}
                  className={`rounded-full px-2 py-0.5 text-xs border ${
                    active
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"
                  }`}
                >
                  {t.tag}
                </button>
              );
            })}
          </div>
        </Section>
      )}
    </aside>
  );
}
