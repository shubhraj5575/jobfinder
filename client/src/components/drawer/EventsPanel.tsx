import { useCallback, useEffect, useState } from "react";
import type {
  Application,
  ApplicationEvent,
  ApplicationPatch,
  EventKind,
  Job,
  StatusHistory,
} from "../../types";
import { api } from "../../api";
import {
  NEXT_STEP_PRESETS,
  eventChipLabel,
  googleCalendarUrl,
  isOverdue,
  isoToLocalInput,
} from "../../lib/calendar";
import { timeAgo } from "../../lib/format";

const KIND_LABELS: Record<EventKind, string> = {
  apply_deadline: "Apply deadline",
  follow_up: "Follow up",
  interview: "Interview",
  offer_deadline: "Offer deadline",
  other: "Other",
};

const SOURCE_LABELS: Record<ApplicationEvent["source"], string> = {
  user: "User",
  pipeline: "Pipeline",
  email: "Email",
  worker: "Worker",
  backfill: "Backfill",
};

function emptyDraft(status: Application["status"]) {
  return {
    kind: "follow_up" as EventKind,
    title: NEXT_STEP_PRESETS[status],
    when: "",
    notes: "",
  };
}

export function EventsPanel({
  application,
  job,
  onUpdate,
  onChanged,
}: {
  application: Application;
  job: Job;
  onUpdate: (patch: ApplicationPatch) => Promise<void> | void;
  onChanged?: () => void;
}) {
  const [events, setEvents] = useState<ApplicationEvent[]>([]);
  const [history, setHistory] = useState<StatusHistory[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState(emptyDraft(application.status));
  const [notes, setNotes] = useState(application.notes ?? "");
  const [offerSalary, setOfferSalary] = useState(application.offerSalary ?? "");
  const [offerJoiningDate, setOfferJoiningDate] = useState(application.offerJoiningDate ?? "");
  const [respondBy, setRespondBy] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [eventRows, historyRows] = await Promise.all([
      api.events(application.id),
      api.history(application.id),
    ]);
    setEvents(eventRows);
    setHistory(historyRows);
  }, [application.id]);

  useEffect(() => {
    setDraft(emptyDraft(application.status));
    setNotes(application.notes ?? "");
    setOfferSalary(application.offerSalary ?? "");
    setOfferJoiningDate(application.offerJoiningDate ?? "");
    setRespondBy("");
    setEditingId(null);
    load().catch(() => {});
  }, [
    application.id,
    application.status,
    application.notes,
    application.offerSalary,
    application.offerJoiningDate,
    load,
  ]);

  const refresh = async () => {
    await load();
    onChanged?.();
  };

  const saveEvent = async () => {
    if (!draft.when) return;
    setBusy(true);
    try {
      const body = {
        kind: draft.kind,
        title: draft.title.trim() || KIND_LABELS[draft.kind],
        at: new Date(draft.when).toISOString(),
        notes: draft.notes.trim() || null,
      };
      if (editingId) await api.updateEvent(editingId, body);
      else await api.createEvent(application.id, body);
      setEditingId(null);
      setDraft(emptyDraft(application.status));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const edit = (event: ApplicationEvent) => {
    setEditingId(event.id);
    setDraft({
      kind: event.kind,
      title: event.title,
      when: isoToLocalInput(event.at),
      notes: event.notes ?? "",
    });
  };

  const complete = async (event: ApplicationEvent) => {
    await api.updateEvent(event.id, { completed: !event.completed });
    await refresh();
  };

  const remove = async (event: ApplicationEvent) => {
    await api.deleteEvent(event.id);
    await refresh();
  };

  const saveOfferTerms = async () => {
    await onUpdate({
      offerSalary: offerSalary.trim() || null,
      offerJoiningDate: offerJoiningDate || null,
    });
  };

  const addOfferDeadline = async () => {
    if (!respondBy) return;
    await api.createEvent(application.id, {
      kind: "offer_deadline",
      title: "Respond to offer",
      at: new Date(respondBy).toISOString(),
    });
    setRespondBy("");
    await refresh();
  };

  const gcal = googleCalendarUrl({ ...application, job });
  const scheduled = application.nextEventAt;

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-700">Events</h4>
        {scheduled && (
          <span
            className={`rounded px-1.5 py-0.5 text-xs font-medium ${
              isOverdue(scheduled) ? "bg-red-50 text-red-600" : "bg-amber-50 text-amber-700"
            }`}
          >
            {application.nextEventTitle ? `${application.nextEventTitle} · ` : ""}
            {eventChipLabel(scheduled)}
          </span>
        )}
      </div>

      <div className="mt-3 grid gap-2">
        {events.map((event) => (
          <div
            key={event.id}
            className={`rounded-lg border border-slate-200 bg-white px-2.5 py-2 ${
              event.completed ? "opacity-60" : ""
            }`}
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                    {KIND_LABELS[event.kind]}
                  </span>
                  <span className="text-xs font-medium text-slate-700">{event.title}</span>
                  <span className="text-[11px] text-slate-400">{SOURCE_LABELS[event.source]}</span>
                </div>
                <p
                  className={`mt-1 text-xs ${
                    isOverdue(event.at) && !event.completed ? "text-red-600" : "text-slate-500"
                  }`}
                >
                  {eventChipLabel(event.at)}
                  {event.durationMinutes ? ` · ${event.durationMinutes}m` : ""}
                </p>
                {event.notes && <p className="mt-1 text-xs text-slate-500">{event.notes}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => edit(event)}
                  className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-50"
                >
                  Edit
                </button>
                <button
                  onClick={() => complete(event)}
                  className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-50"
                >
                  {event.completed ? "Reopen" : "Done"}
                </button>
                <button
                  onClick={() => remove(event)}
                  className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-red-500 hover:bg-red-50"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        ))}
        {events.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-300 py-4 text-center text-xs text-slate-400">
            No events
          </div>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <select
          value={draft.kind}
          onChange={(e) => {
            const kind = e.target.value as EventKind;
            setDraft((d) => ({ ...d, kind, title: d.title || KIND_LABELS[kind] }));
          }}
          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        >
          {(Object.keys(KIND_LABELS) as EventKind[]).map((kind) => (
            <option key={kind} value={kind}>
              {KIND_LABELS[kind]}
            </option>
          ))}
        </select>
        <input
          type="datetime-local"
          value={draft.when}
          onChange={(e) => setDraft((d) => ({ ...d, when: e.target.value }))}
          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          value={draft.title}
          onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          value={draft.notes}
          onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <button
          onClick={saveEvent}
          disabled={!draft.when || busy}
          className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {editingId ? "Save event" : "Add event"}
        </button>
        {editingId && (
          <button
            onClick={() => {
              setEditingId(null);
              setDraft(emptyDraft(application.status));
            }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            Cancel
          </button>
        )}
      </div>

      {scheduled && (
        <div className="mt-3 flex items-center gap-2">
          {gcal && (
            <a
              href={gcal}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Google Calendar
            </a>
          )}
          <a
            href={api.icsUrl(application.id)}
            download
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Download .ics
          </a>
        </div>
      )}

      {application.status === "Offer" && (
        <div className="mt-4 border-t border-slate-200 pt-3">
          <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Offer</h5>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <input
              type="text"
              value={offerSalary}
              onChange={(e) => setOfferSalary(e.target.value)}
              onBlur={saveOfferTerms}
              placeholder="Offer salary"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={offerJoiningDate}
              onChange={(e) => setOfferJoiningDate(e.target.value)}
              onBlur={saveOfferTerms}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="datetime-local"
              value={respondBy}
              onChange={(e) => setRespondBy(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <button
              onClick={addOfferDeadline}
              disabled={!respondBy}
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
            >
              Add respond-by
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 border-t border-slate-200 pt-3">
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            if (notes !== (application.notes ?? "")) onUpdate({ notes });
          }}
          placeholder="Notes"
          rows={2}
          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
      </div>

      <div className="mt-4 border-t border-slate-200 pt-3">
        <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Timeline</h5>
        <div className="mt-2 space-y-1.5">
          {history.map((h) => (
            <div key={h.id} className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-slate-700">{h.toStatus}</span>
              <span>{h.fromStatus ? `from ${h.fromStatus}` : "created"}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">
                {SOURCE_LABELS[h.source]}
              </span>
              <span className="ml-auto text-[11px] text-slate-400">{timeAgo(h.at)}</span>
            </div>
          ))}
          {history.length === 0 && <p className="text-xs text-slate-400">No timeline yet</p>}
        </div>
      </div>
    </div>
  );
}
