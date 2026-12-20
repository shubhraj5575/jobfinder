import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { ApplicationWithJob } from "../types";
import { composeText, emptyReferral, legacyReferrals, matchesFilter, statuses, type Channel, type Referral, type ReferralFilter, type ReferralStatus } from "../lib/referrals";

const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
const action = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
const filters: { label: string; value: ReferralFilter }[] = [
  { label: "Sent", value: "Sent" }, { label: "Accepted", value: "Accepted" },
  { label: "Referral requested", value: "Requested" }, { label: "Referred", value: "Referred" },
];

export default function Referrals({ applications, onOpen }: { applications: ApplicationWithJob[]; onOpen: (app: ApplicationWithJob) => void }) {
  const [rows, setRows] = useState<Referral[]>([]);
  const [selected, setSelected] = useState<Referral | null>(null);
  const [form, setForm] = useState<Referral | null>(null);
  const [filter, setFilter] = useState<ReferralFilter>("All");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = () => api.referrals<Referral[]>().then((data) => setRows(data.map(r => ({ ...r, referralAsked: !!r.referralAsked })))).catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  useEffect(() => { void load(); }, []);
  const all = useMemo(() => [...rows, ...legacyReferrals(applications).filter((old) => !rows.some((row) => row.applicationId === old.applicationId && row.contactName.toLowerCase() === old.contactName.toLowerCase()))], [rows, applications]);
  const visible = all.filter((r) => matchesFilter(r, filter));
  const job = (id: number) => applications.find((a) => a.id === id);
  const save = async () => {
    if (!form) return;
    if (all.some((r) => r.id !== form.id && r.applicationId === form.applicationId && r.contactName.toLowerCase() === form.contactName.trim().toLowerCase())) {
      setError("This contact is already tracked for this application."); return;
    }
    setError("");
    try {
      const { id, ...data } = form;
      const saved = await api.saveReferral(id > 0 ? id : null, data) as Referral;
      setForm(null); setSelected({ ...saved, referralAsked: !!saved.referralAsked }); await load();
    } catch (e) { setError((e as Error).message); }
  };
  const compose = (r: Referral) => {
    const a = job(r.applicationId);
    const subject = `Referral request${a ? ` — ${a.job.title} at ${a.job.company}` : ""}`;
    return `mailto:${encodeURIComponent(r.contactEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(composeText(r, a))}`;
  };
  return <div className="flex-1 overflow-y-auto p-5 sm:p-6">
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold text-slate-900">Referrals</h2><p className="mt-1 text-sm text-slate-500">Track outreach for your applications.</p></div><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700" onClick={() => { setError(""); setForm({ ...emptyReferral }); }}>+ Add contact</button></div>
      <div className="my-5 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Filter referrals by stage">{filters.map(({ label, value }) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(filter === value ? "All" : value)} className={`rounded-xl border p-4 text-left transition ${filter === value ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500" : "border-slate-200 bg-white hover:border-slate-400"}`}><span className="block text-xs text-slate-600">{label}</span><span className="mt-1 block text-2xl font-semibold text-slate-900">{all.filter(r => matchesFilter(r, value)).length}</span></button>)}</div>
      {error && !form && <p role="alert" className="mb-3 rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold text-slate-700">{filter === "All" ? "All contacts" : filters.find(f => f.value === filter)?.label} <span className="font-normal text-slate-400">({visible.length})</span></h3>{filter !== "All" && <button onClick={() => setFilter("All")} className="text-sm text-blue-700 hover:underline">Show all</button>}</div>
      {loading ? <p className="text-sm text-slate-500">Loading referrals…</p> : <div className="space-y-2">{visible.map(r => { const a = job(r.applicationId); return <button key={`${r.id}-${r.applicationId}`} type="button" onClick={() => { setError(""); setSelected(r); }} className="flex w-full items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 hover:bg-slate-50"><span className="min-w-0"><span className="block font-medium text-slate-900">{r.contactName}</span><span className="mt-1 block truncate text-sm text-slate-600">{a ? `${a.job.company} · ${a.job.title}` : "Application unavailable"}</span><span className="mt-1 block text-xs text-slate-500">{r.channel} {r.requestedAt ? `· ${r.requestedAt}` : ""}</span></span><span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">{r.status}</span></button>; })}{!visible.length && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">No referrals in this view.</p>}</div>}
    </div>
    {selected && !form && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><section role="dialog" aria-modal="true" aria-label="Referral details" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl"><div className="flex items-start justify-between gap-4"><div><h3 className="text-lg font-semibold text-slate-900">{selected.contactName}</h3><p className="mt-1 text-sm text-slate-500">{job(selected.applicationId)?.job.company} · {selected.status} · {selected.channel}</p></div><button onClick={() => setSelected(null)} aria-label="Close details" className="text-slate-500">✕</button></div>
      <div className="mt-5 space-y-5 text-sm"><div><h4 className="font-medium text-slate-800">Message sent</h4><p className="mt-1 whitespace-pre-wrap text-slate-600">{selected.sentMessage || "No sent message recorded."}</p></div><div><h4 className="font-medium text-slate-800">CV shared</h4><p className="mt-1 text-slate-600">{selected.cvName || "No CV recorded as attached."} {selected.cvUrl && <a className="text-blue-700 underline" href={selected.cvUrl} target="_blank" rel="noreferrer">Open CV ↗</a>}</p></div>{selected.notes && <div><h4 className="font-medium text-slate-800">Notes</h4><p className="mt-1 whitespace-pre-wrap text-slate-600">{selected.notes}</p></div>}<p className="text-slate-500">{selected.requestedAt ? `Contacted ${selected.requestedAt}` : "Contact date not recorded"}{selected.followUpAt ? ` · Follow up ${selected.followUpAt}` : ""}</p></div>
      <div className="mt-5 flex flex-wrap gap-2">{selected.channel === "Email" && selected.contactEmail && <a className={action} href={compose(selected)}>Compose email ↗</a>}{selected.profileUrl && <a className={action} href={selected.profileUrl} target="_blank" rel="noreferrer">Open {selected.channel === "LinkedIn" ? "LinkedIn" : "platform"} ↗</a>}<button className={action} onClick={() => { void navigator.clipboard.writeText(composeText(selected, job(selected.applicationId))).catch(() => setError("Could not copy the draft.")); }}>Copy new draft</button><button className={action} onClick={() => { const a = job(selected.applicationId); if (a) { setSelected(null); onOpen(a); } }}>View application</button><button className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white" onClick={() => { setError(""); setForm(selected); }}>Edit details</button></div><p className="mt-3 text-xs text-slate-400">Opening a channel or copying a draft does not send a message.</p>
    </section></div>}
    {form && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><section role="dialog" aria-modal="true" aria-label="Edit referral" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl"><div className="flex items-center justify-between"><h3 className="text-lg font-semibold">{form.id ? "Edit referral" : "Add contact"}</h3><button onClick={() => setForm(null)} aria-label="Close form">✕</button></div><div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Application<select className={field} value={form.applicationId} onChange={e => setForm({ ...form, applicationId: Number(e.target.value) })}><option value={0}>Choose an application</option>{applications.map(a => <option key={a.id} value={a.id}>{a.job.company} — {a.job.title}</option>)}</select></label>
      <label className="text-sm">Contact name<input className={field} value={form.contactName} onChange={e => setForm({ ...form, contactName: e.target.value })}/></label>
      <label className="text-sm">Status<select className={field} value={form.status} onChange={e => setForm({ ...form, status: e.target.value as ReferralStatus })}>{statuses.map(s => <option key={s}>{s}</option>)}</select></label>
      <label className="text-sm">Channel<select className={field} value={form.channel} onChange={e => setForm({ ...form, channel: e.target.value as Channel })}><option>LinkedIn</option><option>Email</option><option>Other</option></select></label>
      <label className="text-sm">Email address<input type="email" className={field} value={form.contactEmail} onChange={e => setForm({ ...form, contactEmail: e.target.value })}/></label>
      <label className="text-sm sm:col-span-2">Profile or platform URL<input type="url" className={field} value={form.profileUrl} onChange={e => setForm({ ...form, profileUrl: e.target.value })}/></label>
      <label className="text-sm">Contacted on<input type="date" className={field} value={form.requestedAt ?? ""} onChange={e => setForm({ ...form, requestedAt: e.target.value || null })}/></label>
      <label className="text-sm">Follow up on<input type="date" className={field} value={form.followUpAt ?? ""} onChange={e => setForm({ ...form, followUpAt: e.target.value || null })}/></label>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.referralAsked} onChange={e => setForm({ ...form, referralAsked: e.target.checked })}/>A referral was requested in this outreach</label>
      <label className="text-sm sm:col-span-2">Message actually sent<textarea className={field} rows={3} value={form.sentMessage} onChange={e => setForm({ ...form, sentMessage: e.target.value })}/></label>
      <label className="text-sm">CV shared (name)<input className={field} value={form.cvName} onChange={e => setForm({ ...form, cvName: e.target.value })}/></label>
      <label className="text-sm">CV link (optional)<input type="url" className={field} value={form.cvUrl} onChange={e => setForm({ ...form, cvUrl: e.target.value })}/></label>
      <label className="text-sm sm:col-span-2">Notes<textarea className={field} rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
    </div>{error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}<div className="mt-4 flex justify-end gap-2"><button className={action} onClick={() => setForm(null)}>Cancel</button><button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white" onClick={() => void save()}>Save contact</button></div></section></div>}
  </div>;
}
