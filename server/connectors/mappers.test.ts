import { describe, it, expect } from "vitest";
import { toIso } from "./types.ts";
import { mapRemotive } from "./remotive.ts";
import { mapArbeitnow } from "./arbeitnow.ts";
import { mapAdzuna } from "./adzuna.ts";

describe("toIso", () => {
  it("treats a unix-seconds number as UTC", () => {
    // Arbeitnow created_at is seconds, not millis
    expect(toIso(1782088263)).toBe("2026-06-22T00:31:03.000Z");
  });

  it("treats a timezone-less ISO string as UTC", () => {
    // Remotive publication_date has no zone
    expect(toIso("2026-06-19T19:46:09")).toBe("2026-06-19T19:46:09.000Z");
  });

  it("respects an explicit timezone", () => {
    expect(toIso("2026-06-19T19:46:09Z")).toBe("2026-06-19T19:46:09.000Z");
  });

  it("returns null for missing/garbage input", () => {
    expect(toIso(null)).toBeNull();
    expect(toIso("")).toBeNull();
    expect(toIso("not-a-date")).toBeNull();
  });
});

describe("mapRemotive", () => {
  const raw = {
    id: 2090887,
    url: "https://remotive.com/remote-jobs/ai/x-2090887",
    title: "Mid/Senior AI Cinematic Video Editor",
    company_name: "EverAI",
    category: "Artificial Intelligence",
    tags: ["video", "AI/ML"],
    job_type: "full_time",
    publication_date: "2026-06-19T19:46:09",
    candidate_required_location: "Worldwide",
    salary: "",
    description: "<p>Hello</p>",
  };

  it("normalizes a Remotive job to the unified shape", () => {
    const j = mapRemotive(raw);
    expect(j.source).toBe("remotive");
    expect(j.sourceId).toBe("2090887");
    expect(j.title).toBe(raw.title);
    expect(j.company).toBe("EverAI");
    expect(j.location).toBe("Worldwide");
    expect(j.remote).toBe(true);
    expect(j.tags).toEqual(["video", "AI/ML"]);
    expect(j.category).toBe("Artificial Intelligence");
    expect(j.employmentType).toBe("full_time");
    expect(j.url).toBe(raw.url);
    expect(j.postedAt).toBe("2026-06-19T19:46:09.000Z");
  });

  it("stores empty salary as null (no parser)", () => {
    const j = mapRemotive(raw);
    expect(j.salaryRaw).toBeNull();
    expect(j.salaryMin).toBeNull();
  });

  it("keeps a non-empty salary string raw", () => {
    const j = mapRemotive({ ...raw, salary: "$120k - $150k" });
    expect(j.salaryRaw).toBe("$120k - $150k");
    expect(j.salaryMin).toBeNull();
  });
});

describe("mapArbeitnow", () => {
  const raw = {
    slug: "werkstudent-magdeburg-91229",
    company_name: "OST BAU GmbH",
    title: "Werkstudent Marketing",
    description: "<p>Hallo</p>",
    remote: false,
    url: "https://www.arbeitnow.com/jobs/companies/ost-bau/x",
    tags: ["Recruitment"],
    job_types: ["Side", "berufserfahren"],
    location: "Magdeburg",
    created_at: 1782088263,
  };

  it("normalizes an Arbeitnow job, converting unix seconds", () => {
    const j = mapArbeitnow(raw);
    expect(j.source).toBe("arbeitnow");
    expect(j.sourceId).toBe("werkstudent-magdeburg-91229");
    expect(j.company).toBe("OST BAU GmbH");
    expect(j.remote).toBe(false);
    expect(j.location).toBe("Magdeburg");
    expect(j.employmentType).toBe("Side");
    expect(j.postedAt).toBe("2026-06-22T00:31:03.000Z");
    expect(j.salaryRaw).toBeNull();
  });
});

describe("mapAdzuna", () => {
  const raw = {
    id: "4567",
    title: "Backend Engineer",
    company: { display_name: "Globex" },
    location: { display_name: "London, UK" },
    created: "2026-06-18T08:00:00Z",
    redirect_url: "https://www.adzuna.com/details/4567",
    description: "Build things.",
    salary_min: 60000,
    salary_max: 80000,
    category: { label: "IT Jobs" },
    contract_time: "full_time",
  };

  it("normalizes an Adzuna job with salary range and currency", () => {
    const j = mapAdzuna(raw, "gb");
    expect(j.source).toBe("adzuna");
    expect(j.sourceId).toBe("4567");
    expect(j.company).toBe("Globex");
    expect(j.location).toBe("London, UK");
    expect(j.url).toBe("https://www.adzuna.com/details/4567");
    expect(j.salaryMin).toBe(60000);
    expect(j.salaryMax).toBe(80000);
    expect(j.salaryCurrency).toBe("GBP");
    expect(j.category).toBe("IT Jobs");
    expect(j.postedAt).toBe("2026-06-18T08:00:00.000Z");
  });
});
