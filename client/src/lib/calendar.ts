import type { ApplicationStatus, ApplicationWithJob } from "../types";

/** Sensible next-step title per column, prefilled in the drawer editor. */
export const NEXT_STEP_PRESETS: Record<ApplicationStatus, string> = {
  Saved: "Apply deadline",
  Applied: "Follow up",
  "In Process": "Screening",
  Interviewing: "Interview",
  Offer: "Respond to offer",
  Rejected: "Follow up",
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** ISO → Google Calendar's compact UTC stamp (20260704T103000Z). */
function gcalStamp(iso: string): string {
  const d = new Date(iso);
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/**
 * No-OAuth "add to Google Calendar" link (template URL). Pairs with the .ics
 * download for every other calendar app.
 */
export function googleCalendarUrl(app: ApplicationWithJob): string | null {
  if (!app.nextEventAt) return null;
  const start = new Date(app.nextEventAt);
  const end = new Date(start.getTime() + 60 * 60_000);
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: `${app.nextEventTitle || "Next step"} — ${app.job.company} (${app.job.title})`,
    dates: `${gcalStamp(start.toISOString())}/${gcalStamp(end.toISOString())}`,
    details: `${app.job.title} @ ${app.job.company}\nApply/posting: ${app.job.url}${
      app.notes ? `\n\n${app.notes}` : ""
    }`,
    location: app.job.remote ? "Remote" : app.job.location ?? "",
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

/** ISO → value for <input type="datetime-local"> in the user's timezone. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

/** Short human chip label ("Fri, Jul 4 · 3:30 PM"). */
export function eventChipLabel(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function isOverdue(iso: string): boolean {
  return new Date(iso).getTime() < Date.now();
}
