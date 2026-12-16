import { useEffect, useState } from "react";
import { api } from "../api";
import type { ApplicationEvent, ApplicationWithJob, Job } from "../types";

type CalendarEvent = { event: ApplicationEvent; application: ApplicationWithJob };

export default function TrackingCalendar({ applications, onSelect }: {
  applications: ApplicationWithJob[];
  onSelect: (job: Job) => void;
}) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    Promise.all(applications.map(async (application) =>
      (await api.events(application.id)).map((event) => ({ event, application }))
    )).then((results) => {
      if (!cancelled) setEvents(results.flat());
    }).catch(() => {
      if (!cancelled) { setEvents([]); setError(true); }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [applications, retry]);

  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const offset = month.getDay();
  return (
    <div className="flex-1 overflow-auto p-4">
      <div className="mb-4 flex items-center gap-3">
        <button aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="rounded border px-3 py-1 hover:bg-slate-50">‹</button>
        <h2 className="min-w-40 text-center font-semibold text-slate-800">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <button aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="rounded border px-3 py-1 hover:bg-slate-50">›</button>
      </div>
      {loading ? <p className="text-sm text-slate-500">Loading events…</p> : error ? (
        <p className="text-sm text-red-700">Could not load events. <button className="underline" onClick={() => setRetry((n) => n + 1)}>Try again</button></p>
      ) : (
        <div className="min-w-[700px] overflow-hidden rounded-lg border border-slate-200">
          <div className="grid grid-cols-7 bg-slate-50 text-center text-xs font-medium text-slate-500">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div key={day} className="p-2">{day}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, index) => {
              const day = index - offset + 1;
              const dayEvents = events.filter(({ event }) => {
                const date = new Date(event.at);
                return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth() && date.getDate() === day;
              }).sort((a, b) => new Date(a.event.at).getTime() - new Date(b.event.at).getTime());
              return <div key={index} className="min-h-28 border-t border-r border-slate-200 p-2 text-xs">
                {day > 0 && day <= days && <><span className="font-medium text-slate-500">{day}</span>
                  {dayEvents.map(({ event, application }) => <button key={event.id} onClick={() => onSelect(application.job)} className={`mt-1 block w-full rounded bg-blue-50 p-1 text-left text-blue-800 hover:bg-blue-100 ${event.completed ? "opacity-50" : ""}`}>
                    <span className="block">{new Date(event.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · {event.title}</span>
                    <span className="block truncate text-blue-600">{application.job.company} · {application.job.title}</span>
                  </button>)}
                </>}
              </div>;
            })}
          </div>
        </div>
      )}
      {!loading && !error && events.length === 0 && <p className="mt-3 text-sm text-slate-500">No events yet. Add an interview, deadline or follow-up from a tracked job.</p>}
    </div>
  );
}
