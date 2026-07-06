import { useEffect, useState } from "react";
import { api } from "../api";
import { ARCHETYPES, ARCHETYPE_LABELS, type Archetype, type Profile } from "../types";

interface Props {
  showToast: (msg: string) => void;
  /** Bubble up so the parent can re-run search (scores may now apply). */
  onSaved?: () => void;
}

interface SyncPreview {
  parsed: Profile;
  merged: Profile;
  current: Profile | null;
}

const EMPTY: Profile = {
  summary: "",
  targetRoles: [],
  targetArchetypes: [],
  skills: [],
  experiences: [],
  education: [],
  preferences: { geo: ["India", "Remote"], remoteOk: true },
};

const csv = (s: string): string[] =>
  s.split(",").map((x) => x.trim()).filter(Boolean);
const toCsv = (a: string[] | undefined): string => (a ?? []).join(", ");

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
      {label}
      {children}
    </label>
  );
}

const input =
  "rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100";

export default function ProfileEditor({ showToast, onSaved }: Props) {
  const [p, setP] = useState<Profile>(EMPTY);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [rolesCsv, setRolesCsv] = useState("");
  const [skillsCsv, setSkillsCsv] = useState("");
  const [geoCsv, setGeoCsv] = useState("India, Remote");
  const [expJson, setExpJson] = useState("[]");
  const [eduJson, setEduJson] = useState("[]");
  const [busy, setBusy] = useState(false);
  const [syncPreview, setSyncPreview] = useState<SyncPreview | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);

  const loadProfile = () =>
    api
      .getProfile()
      .then((row) => {
        if (!row) return;
        setP(row.profile);
        setFilePath(row.filePath);
        setUpdatedAt(row.updatedAt);
        setRolesCsv(toCsv(row.profile.targetRoles));
        setSkillsCsv(toCsv(row.profile.skills));
        setGeoCsv(toCsv(row.profile.preferences?.geo));
        setExpJson(JSON.stringify(row.profile.experiences ?? [], null, 2));
        setEduJson(JSON.stringify(row.profile.education ?? [], null, 2));
      })
      .catch(() => {});

  useEffect(() => {
    loadProfile();
  }, []);

  const toggleArchetype = (a: Archetype) =>
    setP((prev) => ({
      ...prev,
      targetArchetypes: prev.targetArchetypes.includes(a)
        ? prev.targetArchetypes.filter((x) => x !== a)
        : [...prev.targetArchetypes, a],
    }));

  const save = async () => {
    let experiences: Profile["experiences"];
    let education: Profile["education"];
    try {
      experiences = JSON.parse(expJson || "[]");
      education = JSON.parse(eduJson || "[]");
    } catch {
      showToast("Experiences/Education must be valid JSON arrays.");
      return;
    }
    const profile: Profile = {
      ...p,
      targetRoles: csv(rolesCsv),
      skills: csv(skillsCsv),
      experiences,
      education,
      preferences: { ...p.preferences, geo: csv(geoCsv) },
    };
    setBusy(true);
    try {
      const row = await api.saveProfile(profile);
      setUpdatedAt(row.updatedAt);
      setFilePath(row.filePath);
      showToast("Profile saved — open a job and hit ✨ Score match.");
      onSaved?.();
    } catch (e) {
      showToast(`Couldn't save: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const startResumeSync = async () => {
    setSyncBusy(true);
    try {
      const preview = await api.syncResume(true);
      if (!preview.parsed) throw new Error("Preview came back empty — try again.");
      setSyncPreview({
        parsed: preview.parsed,
        merged: preview.merged,
        current: preview.current ?? null,
      });
    } catch (e) {
      showToast(`Couldn't read resume: ${(e as Error).message}`);
    } finally {
      setSyncBusy(false);
    }
  };

  const confirmResumeSync = async () => {
    if (!syncPreview) return;
    setSyncBusy(true);
    try {
      // Send back the previewed merged profile so the server saves EXACTLY
      // what the user approved — no second LLM parse (which could differ).
      await api.syncResume(false, syncPreview.merged);
      setSyncPreview(null);
      await loadProfile();
      showToast("Profile updated from resume — cached match scores will re-score as needed.");
      onSaved?.();
    } catch (e) {
      showToast(`Couldn't sync resume: ${(e as Error).message}`);
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl overflow-y-auto p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-slate-900">Resume profile</h2>
        {updatedAt && (
          <span className="text-xs text-slate-400">
            saved {new Date(updatedAt).toLocaleString()}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-500">
        Drives AI match-scoring and tailoring. {filePath ? `Linked file: ${filePath}.` : ""}
      </p>

      <div className="mt-3 flex items-center justify-between rounded-xl border border-dashed border-blue-200 bg-blue-50/50 p-3">
        <p className="text-xs text-slate-600">
          Have a resume PDF at the repo root (or set <code className="font-mono">RESUME_PDF_PATH</code>)?
          Sync it into this profile with one click.
        </p>
        <button
          onClick={startResumeSync}
          disabled={syncBusy}
          className="ml-3 shrink-0 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-60"
        >
          {syncBusy ? "Reading…" : "Sync from resume PDF"}
        </button>
      </div>

      {syncPreview && (
        <div className="mt-3 space-y-3 rounded-xl border border-blue-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">Preview: resume sync</h3>

          <div>
            <div className="text-xs font-medium text-slate-500">Summary</div>
            <p className="text-sm text-slate-800">{syncPreview.parsed.summary || "(none extracted)"}</p>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500">
              Skills ({syncPreview.parsed.skills.length})
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {syncPreview.parsed.skills.map((s, i) => (
                <span
                  key={`${s}-${i}`}
                  className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700"
                >
                  {s}
                </span>
              ))}
              {!syncPreview.parsed.skills.length && (
                <span className="text-xs text-slate-400">(none extracted)</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="text-xs font-medium text-slate-500">
                Target roles{" "}
                {syncPreview.current?.targetRoles?.length ? (
                  <span className="text-slate-400">(kept from current profile)</span>
                ) : (
                  <span className="text-slate-400">(adopted from resume)</span>
                )}
              </div>
              <p className="text-sm text-slate-800">
                {syncPreview.merged.targetRoles.join(", ") || "(none)"}
              </p>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">
                Target archetypes{" "}
                {syncPreview.current?.targetArchetypes?.length ? (
                  <span className="text-slate-400">(kept from current profile)</span>
                ) : (
                  <span className="text-slate-400">(adopted from resume)</span>
                )}
              </div>
              <p className="text-sm text-slate-800">
                {syncPreview.merged.targetArchetypes.map((a) => ARCHETYPE_LABELS[a]).join(", ") || "(none)"}
              </p>
            </div>
          </div>

          <div className="text-xs font-medium text-slate-500">
            Experiences: {syncPreview.parsed.experiences.length} · Education:{" "}
            {syncPreview.parsed.education.length}
          </div>

          <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-500">
            Preferences (geo, remote, salary, work auth, notice period) are never taken from the
            resume — your current settings will be kept as-is.
          </p>

          <div className="flex gap-2">
            <button
              onClick={confirmResumeSync}
              disabled={syncBusy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
            >
              {syncBusy ? "Saving…" : "Confirm"}
            </button>
            <button
              onClick={() => setSyncPreview(null)}
              disabled={syncBusy}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <Field label="Summary">
          <textarea
            value={p.summary}
            onChange={(e) => setP({ ...p, summary: e.target.value })}
            rows={3}
            placeholder="AI Product Manager with 5y building LLM products…"
            className={input}
          />
        </Field>

        <Field label="Target roles (comma-separated)">
          <input value={rolesCsv} onChange={(e) => setRolesCsv(e.target.value)} className={input} />
        </Field>

        <div className="flex flex-col gap-1.5 text-xs font-medium text-slate-500">
          Target archetypes
          <div className="flex flex-wrap gap-3">
            {ARCHETYPES.map((a) => (
              <label key={a} className="flex items-center gap-1.5 font-normal text-slate-700">
                <input
                  type="checkbox"
                  checked={p.targetArchetypes.includes(a)}
                  onChange={() => toggleArchetype(a)}
                  className="rounded border-slate-300"
                />
                {ARCHETYPE_LABELS[a]}
              </label>
            ))}
          </div>
        </div>

        <Field label="Skills (comma-separated)">
          <input value={skillsCsv} onChange={(e) => setSkillsCsv(e.target.value)} className={input} />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Preferred geos (comma-separated)">
            <input value={geoCsv} onChange={(e) => setGeoCsv(e.target.value)} className={input} />
          </Field>
          <Field label="Expected salary">
            <input
              value={p.preferences.salaryExpectation ?? ""}
              onChange={(e) =>
                setP({ ...p, preferences: { ...p.preferences, salaryExpectation: e.target.value } })
              }
              placeholder="e.g. ₹40-50L"
              className={input}
            />
          </Field>
          <Field label="Work authorization">
            <input
              value={p.preferences.workAuth ?? ""}
              onChange={(e) =>
                setP({ ...p, preferences: { ...p.preferences, workAuth: e.target.value } })
              }
              placeholder="e.g. Indian citizen"
              className={input}
            />
          </Field>
          <Field label="Notice period (days)">
            <input
              type="number"
              value={p.preferences.noticePeriodDays ?? ""}
              onChange={(e) =>
                setP({
                  ...p,
                  preferences: {
                    ...p.preferences,
                    noticePeriodDays: e.target.value ? Number(e.target.value) : undefined,
                  },
                })
              }
              className={input}
            />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={p.preferences.remoteOk}
            onChange={(e) =>
              setP({ ...p, preferences: { ...p.preferences, remoteOk: e.target.checked } })
            }
            className="rounded border-slate-300"
          />
          Open to remote
        </label>

        <Field label="Experiences (JSON: [{company,title,period?,achievements:[]}])">
          <textarea
            value={expJson}
            onChange={(e) => setExpJson(e.target.value)}
            rows={5}
            className={`${input} font-mono text-xs`}
          />
        </Field>

        <Field label="Education (JSON: [{school,degree?,period?}])">
          <textarea
            value={eduJson}
            onChange={(e) => setEduJson(e.target.value)}
            rows={3}
            className={`${input} font-mono text-xs`}
          />
        </Field>

        <button
          onClick={save}
          disabled={busy}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save profile"}
        </button>
      </div>
    </div>
  );
}
