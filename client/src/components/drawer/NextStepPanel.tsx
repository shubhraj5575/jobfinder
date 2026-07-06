import { useEffect, useState } from "react";
import type { Application, ApplicationPatch, Job } from "../../types";
import { api } from "../../api";
import {
  NEXT_STEP_PRESETS,
  eventChipLabel,
  googleCalendarUrl,
  isOverdue,
  isoToLocalInput,
} from "../../lib/calendar";

/** Schedule the next step (interview/follow-up/deadline) + notes, with
 *  one-click Google Calendar and .ics export. */
export function NextStepPanel({
  application,
  job,
  onUpdate,
}: {
  application: Application;
  job: Job;
  onUpdate: (patch: ApplicationPatch) => void;
}) {
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    setTitle(application.nextEventTitle ?? NEXT_STEP_PRESETS[application.status]);
    setWhen(application.nextEventAt ? isoToLocalInput(application.nextEventAt) : "");
    setNotes(application.notes ?? "");
  }, [application.id, application.nextEventAt, application.nextEventTitle, application.status]);

  const gcal = googleCalendarUrl({ ...application, job });
  const scheduled = application.nextEventAt;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-700">📅 Next step</h4>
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

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Interview, Follow up"
          className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <input
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <button
          onClick={() =>
            when &&
            onUpdate({
              nextEventAt: new Date(when).toISOString(),
              nextEventTitle: title.trim() || null,
            })
          }
          disabled={!when}
          className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {scheduled ? "Update" : "Schedule"}
        </button>
        {scheduled && (
          <button
            onClick={() => onUpdate({ nextEventAt: null, nextEventTitle: null })}
            className="text-xs text-slate-400 hover:text-red-500"
          >
            Clear
          </button>
        )}
      </div>

      {scheduled && (
        <div className="mt-2 flex items-center gap-2">
          {gcal && (
            <a
              href={gcal}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Add to Google Calendar ↗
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

      <div className="mt-3">
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            if (notes !== (application.notes ?? "")) onUpdate({ notes });
          }}
          placeholder="Notes (recruiter name, salary discussed, prep links…) — saved on click-away"
          rows={2}
          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
        />
      </div>
    </div>
  );
}
