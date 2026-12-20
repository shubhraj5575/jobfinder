import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { ApplicationWithJob } from "../types";

type Status = "To contact" | "Invitation sent" | "Connected" | "Referral requested" | "Referred" | "Declined";
interface Referral {
  id: number; applicationId: number; contactName: string; profileUrl: string; status: Status;
  requestedAt: string | null; followUpAt: string | null; notes: string;
}
const statuses: Status[] = ["To contact", "Invitation sent", "Connected", "Referral requested", "Referred", "Declined"];
const empty: Referral = { id: 0, applicationId: 0, contactName: "", profileUrl: "", status: "To contact", requestedAt: null, followUpAt: null, notes: "" };
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";

// Preserve visibility of the invitations already recorded in application notes.
function legacyReferrals(applications: ApplicationWithJob[]): Referral[] {
  return applications.flatMap((a) => {
    const m = a.notes?.match(/(\d{1,2}) Dec (\d{4}): Sent a LinkedIn connection invitation with a referral request to DTU alumnus ([^(]+)\s*\((https:\/\/www\.linkedin\.com\/in\/[^)]+)\)/i);
    if (!m) return [];
    return [{ ...empty, id: -a.id, applicationId: a.id, contactName: m[3].trim(), profileUrl: m[4], status: "Invitation sent" as Status, requestedAt: `${m[2]}-12-${m[1].padStart(2, "0")}`, notes: "Imported from application notes: invitation pending; CV not attached." }];
  });
}

export default function Referrals({ applications, onOpen }: { applications: ApplicationWithJob[]; onOpen: (app: ApplicationWithJob) => void }) {
  const [rows, setRows] = useState<Referral[]>([]);
  const [form, setForm] = useState<Referral | null>(null);
  const [filter, setFilter] = useState("All");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = () => api.referrals<Referral[]>().then(setRows).catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  useEffect(() => { void load(); }, []);
  const all = useMemo(() => [...rows, ...legacyReferrals(applications).filter((old) => !rows.some((row) => row.applicationId === old.applicationId && row.contactName.toLowerCase() === old.contactName.toLowerCase()))], [rows, applications]);
  const visible = all.filter((r) => filter === "All" || r.status === filter);
  const job = (id: number) => applications.find((a) => a.id === id);
  const save = async () => {
    if (!form) return;
    if (all.some((r) => r.id !== form.id && r.applicationId === form.applicationId && r.contactName.toLowerCase() === form.contactName.trim().toLowerCase())) {
      setError("This contact is already tracked for this application.");
      return;
    }
    setError("");
    try {
      const { id, ...data } = form;
      await api.saveReferral(id > 0 ? id : null, data);
      setForm(null); await load();
    } catch (e) { setError((e as Error).message); }
  };
  const message = (r: Referral) => {
    const app = job(r.applicationId);
    return `Hi ${r.contactName.split(" ")[0]}, I have applied for the ${app?.job.title ?? "role"} at ${app?.job.company ?? "your company"}. If you’re comfortable referring me, I’d be grateful. I can share my CV and any details. Thank you!`;
  };
  return <div className="flex-1 overflow-y-auto p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-bold text-slate-900">Referrals</h2><p className="mt-1 text-sm text-slate-500">Track contacts and follow-ups for your applications. Messages are sent by you.</p></div><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white" onClick={() => { setError(""); setForm({ ...empty }); }}>+ Add contact</button></div>
    <div className="my-5 grid gap-3 sm:grid-cols-4">{[["Contacts", all.length], ["Invitations sent", all.filter(r => r.status === "Invitation sent").length], ["Referral requested", all.filter(r => r.status === "Referral requested").length], ["Referred", all.filter(r => r.status === "Referred").length]].map(([label,count]) => <div key={label} className="rounded-xl border bg-white p-4"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-2xl font-semibold">{count}</div></div>)}</div>
    {error && <p role="alert" className="mb-3 rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="mb-3 flex items-center gap-2"><label htmlFor="ref-filter" className="text-sm text-slate-600">Status</label><select id="ref-filter" className="rounded border p-1 text-sm" value={filter} onChange={e => setFilter(e.target.value)}><option>All</option>{statuses.map(s => <option key={s}>{s}</option>)}</select></div>
    {loading ? <p className="text-sm text-slate-500">Loading referrals…</p> : <div className="space-y-3">{visible.map(r => { const app = job(r.applicationId); return <article key={`${r.id}-${r.applicationId}`} className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-semibold text-slate-900">{r.contactName} <span className="ml-2 rounded bg-blue-50 px-2 py-1 text-xs text-blue-700">{r.status}</span></div><button className="mt-1 text-left text-sm text-slate-600 hover:underline" onClick={() => app && onOpen(app)}>{app ? `${app.job.company} · ${app.job.title}` : "Application unavailable"}</button><p className="mt-1 text-xs text-slate-500">{r.requestedAt ? `Contacted ${r.requestedAt}` : "Not contacted yet"}{r.followUpAt ? ` · Follow up ${r.followUpAt}` : ""}</p>{r.notes && <p className="mt-2 text-sm text-slate-600">{r.notes}</p>}</div><div className="flex flex-wrap gap-2">{r.profileUrl && <a className="rounded border px-3 py-1.5 text-sm" href={r.profileUrl} target="_blank" rel="noreferrer">Profile ↗</a>}<button className="rounded border px-3 py-1.5 text-sm" onClick={() => { void navigator.clipboard.writeText(message(r)).catch(() => setError("Could not copy the message.")); }}>Copy message</button><button className="rounded border px-3 py-1.5 text-sm" onClick={() => { setError(""); setForm(r); }}>Edit</button></div></div></article>; })}{visible.length === 0 && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">No contacts in this view yet.</p>}</div>}
    {form && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><div role="dialog" aria-modal="true" aria-label="Referral contact" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl"><div className="flex justify-between"><h3 className="text-lg font-semibold">{form.id ? "Edit contact" : "Add contact"}</h3><button onClick={() => setForm(null)} aria-label="Close">✕</button></div><div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Application<select className={`${input} mt-1`} value={form.applicationId} onChange={e => setForm({ ...form, applicationId: Number(e.target.value) })}><option value={0}>Choose an application</option>{applications.map(a => <option key={a.id} value={a.id}>{a.job.company} — {a.job.title}</option>)}</select></label>
      <label className="text-sm">Contact name<input className={`${input} mt-1`} value={form.contactName} onChange={e => setForm({ ...form, contactName: e.target.value })}/></label>
      <label className="text-sm">Status<select className={`${input} mt-1`} value={form.status} onChange={e => setForm({ ...form, status: e.target.value as Status })}>{statuses.map(s => <option key={s}>{s}</option>)}</select></label>
      <label className="text-sm sm:col-span-2">Profile URL<input className={`${input} mt-1`} value={form.profileUrl} onChange={e => setForm({ ...form, profileUrl: e.target.value })}/></label>
      <label className="text-sm">Contacted on<input type="date" className={`${input} mt-1`} value={form.requestedAt ?? ""} onChange={e => setForm({ ...form, requestedAt: e.target.value || null })}/></label>
      <label className="text-sm">Follow up on<input type="date" className={`${input} mt-1`} value={form.followUpAt ?? ""} onChange={e => setForm({ ...form, followUpAt: e.target.value || null })}/></label>
      <label className="text-sm sm:col-span-2">Notes<textarea className={`${input} mt-1`} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
    </div>{error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}<div className="mt-4 flex justify-end gap-2"><button className="rounded border px-4 py-2 text-sm" onClick={() => setForm(null)}>Cancel</button><button className="rounded bg-blue-600 px-4 py-2 text-sm text-white" onClick={() => void save()}>Save contact</button></div></div></div>}
  </div>;
}
