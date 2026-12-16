import { useState } from "react";
import type { Application, ApplicationPatch } from "../../types";

export function NotesPanel({ application, onSave }: {
  application: Application;
  onSave: (patch: ApplicationPatch) => Promise<void> | void;
}) {
  const [notes, setNotes] = useState(application.notes ?? "");
  const [feedback, setFeedback] = useState(application.rejectionFeedback ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const dirty = notes !== (application.notes ?? "") || feedback !== (application.rejectionFeedback ?? "");

  return (
    <form className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setMessage("");
        try {
          await onSave({ notes: notes.trim() || null, rejectionFeedback: feedback.trim() || null });
          setNotes(notes.trim());
          setFeedback(feedback.trim());
          setMessage("Saved");
        } catch (error) {
          setMessage((error as Error).message);
        } finally {
          setSaving(false);
        }
      }}>
      <h3 className="text-sm font-semibold text-slate-800">Application notes</h3>
      <label className="block text-xs font-medium text-slate-600">
        Rejection feedback
        <textarea className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
          rows={2} maxLength={4000} disabled={saving} value={feedback}
          placeholder="What reason did the employer give?"
          onChange={(event) => { setFeedback(event.target.value); setMessage(""); }} />
      </label>
      <label className="block text-xs font-medium text-slate-600">
        Personal notes
        <textarea className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
          rows={3} disabled={saving} value={notes}
          placeholder="What did you learn? What would you change next time?"
          onChange={(event) => { setNotes(event.target.value); setMessage(""); }} />
      </label>
      <div className="flex items-center gap-3">
        <button disabled={!dirty || saving} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
          {saving ? "Saving…" : "Save notes"}
        </button>
        <span className="text-xs text-slate-600" role="status">{message}</span>
      </div>
    </form>
  );
}
