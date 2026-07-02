import { describe, it, expect } from "vitest";
import { buildIcs, buildCalendar } from "./calendar.ts";

const BASE = {
  uid: "app-7@jobfinder",
  start: "2026-07-04T10:30:00.000Z",
  summary: "Follow up — Acme Corp",
};

/** ICS uses CRLF; unfold continuation lines (CRLF + space) before asserting. */
function unfolded(ics: string): string[] {
  return ics.replace(/\r\n[ \t]/g, "").split("\r\n");
}

describe("buildIcs", () => {
  it("produces a VCALENDAR wrapping one VEVENT with UID and summary", () => {
    const ics = buildIcs(BASE);
    const lines = unfolded(ics);
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("BEGIN:VEVENT");
    expect(lines).toContain("UID:app-7@jobfinder");
    expect(lines).toContain("SUMMARY:Follow up — Acme Corp");
    expect(lines).toContain("END:VEVENT");
    expect(lines[lines.length - 1]).toBe("END:VCALENDAR");
  });

  it("formats DTSTART in UTC and defaults DTEND to one hour later", () => {
    const lines = unfolded(buildIcs(BASE));
    expect(lines).toContain("DTSTART:20260704T103000Z");
    expect(lines).toContain("DTEND:20260704T113000Z");
  });

  it("honors an explicit duration", () => {
    const lines = unfolded(buildIcs({ ...BASE, durationMinutes: 30 }));
    expect(lines).toContain("DTEND:20260704T110000Z");
  });

  it("escapes commas, semicolons, backslashes and newlines in text fields", () => {
    const lines = unfolded(
      buildIcs({
        ...BASE,
        summary: "Interview; Acme, round 1",
        description: "Bring\nnotes\\slides",
      })
    );
    expect(lines).toContain("SUMMARY:Interview\\; Acme\\, round 1");
    expect(lines).toContain("DESCRIPTION:Bring\\nnotes\\\\slides");
  });

  it("includes optional URL and LOCATION when provided", () => {
    const lines = unfolded(
      buildIcs({ ...BASE, url: "https://acme.example/jobs/1", location: "Remote" })
    );
    expect(lines).toContain("URL:https://acme.example/jobs/1");
    expect(lines).toContain("LOCATION:Remote");
  });

  it("folds lines longer than 75 octets with CRLF + space continuations", () => {
    const long = "x".repeat(200);
    const ics = buildIcs({ ...BASE, description: long });
    for (const raw of ics.split("\r\n")) {
      expect(Buffer.byteLength(raw, "utf8")).toBeLessThanOrEqual(75);
    }
    // Unfolding restores the full value.
    expect(unfolded(ics)).toContain(`DESCRIPTION:${long}`);
  });
});

describe("buildCalendar (subscribable feed)", () => {
  it("renders multiple VEVENTs in one VCALENDAR with a calendar name", () => {
    const ics = buildCalendar(
      [
        { uid: "a@jobfinder", start: "2026-07-04T10:00:00.000Z", summary: "Apply — Acme" },
        { uid: "b@jobfinder", start: "2026-07-05T10:00:00.000Z", summary: "Follow up — Globex" },
      ],
      { name: "JobFinder" }
    );
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics.match(/BEGIN:VCALENDAR/g)).toHaveLength(1);
    expect(ics).toContain("X-WR-CALNAME:JobFinder");
    expect(ics).toContain("UID:a@jobfinder");
    expect(ics).toContain("UID:b@jobfinder");
  });

  it("renders an empty feed as a valid empty calendar", () => {
    const ics = buildCalendar([]);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("END:VCALENDAR");
    expect(ics).not.toContain("BEGIN:VEVENT");
  });
});
