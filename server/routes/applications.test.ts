import { describe, it, expect } from "vitest";
import { buildCalendar } from "../services/calendar.ts";
import { applicationEventRowToIcsEvent } from "./applications.ts";

const app = {
  id: 10,
  jobId: 20,
  status: "Applied" as const,
  notes: "Bring portfolio",
  rejectionFeedback: null,
  appliedAt: "2026-07-01T00:00:00.000Z",
  createdAt: "2026-07-01T00:00:00.000Z",
  updatedAt: "2026-07-01T00:00:00.000Z",
  tailoredDocId: null,
  nextEventAt: null,
  nextEventTitle: null,
  offerSalary: null,
  offerJoiningDate: null,
};

const job = {
  id: 20,
  source: "test",
  sourceId: "job-1",
  title: "Business Analyst",
  company: "Acme",
  location: "Bengaluru",
  remote: false,
  tags: [],
  category: null,
  employmentType: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryRaw: null,
  url: "https://example.com/job",
  description: null,
  postedAt: null,
  fetchedAt: "2026-07-01T00:00:00.000Z",
  dedupKey: "k",
  mergeKey: "m",
  eligibility: "pass" as const,
  eligibilityReason: null,
  deadline: null,
  deadlineSource: "none" as const,
};

function row(id: number, title: string, at: string) {
  return applicationEventRowToIcsEvent({
    application_events: {
      id,
      applicationId: app.id,
      kind: "interview",
      title,
      at,
      durationMinutes: 45,
      notes: "Panel",
      source: "user",
      completed: false,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    },
    applications: app,
    jobs: job,
  });
}

describe("application calendar mapping", () => {
  it("emits multiple event UIDs with the event id format", () => {
    const ics = buildCalendar([
      row(1, "Recruiter screen", "2026-07-10T09:00:00.000Z"),
      row(2, "Panel", "2026-07-11T09:00:00.000Z"),
    ]);

    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("UID:event-1@jobfinder");
    expect(ics).toContain("UID:event-2@jobfinder");
  });
});
