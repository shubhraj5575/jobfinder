/**
 * Minimal RFC 5545 (.ics) generation for "next step" events on tracked
 * applications — one-event downloads and the subscribable all-events feed
 * (GET /api/calendar.ics). Pure string building — no deps, no I/O — so every
 * calendar app (Apple/Google/Outlook) can import or subscribe without OAuth.
 */

export interface IcsEvent {
  /** Stable identity so re-downloading updates instead of duplicating. */
  uid: string;
  /** ISO 8601 start; rendered as UTC. */
  start: string;
  summary: string;
  description?: string;
  url?: string;
  location?: string;
  durationMinutes?: number;
}

/** RFC 5545 TEXT escaping: backslash first, then structural chars + newlines. */
function escapeText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** 2026-07-04T10:30:00.000Z → 20260704T103000Z */
function formatIcsDate(iso: string): string {
  const d = new Date(iso);
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Fold a content line to ≤75 octets per line (continuations = CRLF + space). */
function fold(line: string): string[] {
  const out: string[] = [];
  let rest = line;
  let limit = 75;
  while (Buffer.byteLength(rest, "utf8") > limit) {
    // Walk back from the char limit until the byte budget fits (multi-byte safe).
    let cut = Math.min(rest.length, limit);
    while (Buffer.byteLength(rest.slice(0, cut), "utf8") > limit) cut--;
    out.push(rest.slice(0, cut));
    rest = " " + rest.slice(cut);
    limit = 75; // continuation lines share the same budget
  }
  out.push(rest);
  return out;
}

function eventLines(event: IcsEvent): string[] {
  const startMs = new Date(event.start).getTime();
  const endMs = startMs + (event.durationMinutes ?? 60) * 60_000;

  const lines: string[] = [
    "BEGIN:VEVENT",
    `UID:${escapeText(event.uid)}`,
    `DTSTAMP:${formatIcsDate(new Date().toISOString())}`,
    `DTSTART:${formatIcsDate(event.start)}`,
    `DTEND:${formatIcsDate(new Date(endMs).toISOString())}`,
    `SUMMARY:${escapeText(event.summary)}`,
  ];
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  lines.push("END:VEVENT");
  return lines;
}

/** N events in one VCALENDAR — the subscribable feed. Stable UIDs mean calendar
 *  apps update events in place on re-sync instead of duplicating. */
export function buildCalendar(events: IcsEvent[], opts: { name?: string } = {}): string {
  const lines: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//jobfinder//EN"];
  if (opts.name) lines.push(`X-WR-CALNAME:${escapeText(opts.name)}`);
  for (const event of events) lines.push(...eventLines(event));
  lines.push("END:VCALENDAR");
  return lines.flatMap(fold).join("\r\n");
}

export function buildIcs(event: IcsEvent): string {
  return buildCalendar([event]);
}
