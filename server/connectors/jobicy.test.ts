import { describe, it, expect } from "vitest";
import { mapJobicy } from "./jobicy.ts";
import type { JobicyJob } from "./jobicy.ts";

// Realistic sample from live probe (2026-06-22)
const RAW_WITH_SALARY: JobicyJob = {
  id: 144378,
  url: "https://jobicy.com/jobs/144378-lead-forest-ecologist",
  jobTitle: "Lead Forest Ecologist",
  companyName: "WSP",
  jobIndustry: ["Education &amp; E-learning"],
  jobType: ["Full-Time"],
  jobGeo: "USA",
  jobLevel: "Senior",
  pubDate: "2026-06-22T01:26:52+00:00",
  salaryMin: 95400,
  salaryMax: 141680,
  salaryCurrency: "USD",
  jobExcerpt: "Short excerpt about the job.",
  jobDescription: "<p>Full HTML description.</p>",
};

const RAW_NO_SALARY: JobicyJob = {
  id: 144367,
  url: "https://jobicy.com/jobs/144367-business-development-manager",
  jobTitle: "Business Development Manager – CDMO",
  companyName: "LGC Group",
  jobIndustry: ["Business Development"],
  jobType: ["Full-Time"],
  jobGeo: "USA",
  jobLevel: "Midweight",
  pubDate: "2026-06-22T01:31:41+00:00",
  jobExcerpt: "Another excerpt.",
  jobDescription: "",
};

describe("mapJobicy", () => {
  it("maps source and sourceId correctly", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.source).toBe("jobicy");
    expect(result.sourceId).toBe("144378");
  });

  it("maps title and company", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.title).toBe("Lead Forest Ecologist");
    expect(result.company).toBe("WSP");
  });

  it("maps location from jobGeo", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.location).toBe("USA");
  });

  it("always sets remote: true (Jobicy is remote-only)", () => {
    expect(mapJobicy(RAW_WITH_SALARY).remote).toBe(true);
    expect(mapJobicy(RAW_NO_SALARY).remote).toBe(true);
  });

  it("maps tags from jobIndustry array", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.tags).toEqual(["Education &amp; E-learning"]);
  });

  it("maps category from first element of jobIndustry", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.category).toBe("Education &amp; E-learning");
  });

  it("maps employmentType from first element of jobType array", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.employmentType).toBe("Full-Time");
  });

  it("maps salaryMin, salaryMax, salaryCurrency when present", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.salaryMin).toBe(95400);
    expect(result.salaryMax).toBe(141680);
    expect(result.salaryCurrency).toBe("USD");
  });

  it("salaryRaw is always null", () => {
    expect(mapJobicy(RAW_WITH_SALARY).salaryRaw).toBeNull();
  });

  it("maps salary as null when missing", () => {
    const result = mapJobicy(RAW_NO_SALARY);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
    expect(result.salaryCurrency).toBeNull();
  });

  it("maps url correctly", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.url).toBe(
      "https://jobicy.com/jobs/144378-lead-forest-ecologist"
    );
  });

  it("maps description from jobDescription when non-empty", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    expect(result.description).toBe("<p>Full HTML description.</p>");
  });

  it("falls back to jobExcerpt when jobDescription is empty", () => {
    const result = mapJobicy(RAW_NO_SALARY);
    expect(result.description).toBe("Another excerpt.");
  });

  it("maps postedAt as exact ISO-8601 UTC for pubDate with +00:00 timezone", () => {
    const result = mapJobicy(RAW_WITH_SALARY);
    // "2026-06-22T01:26:52+00:00" -> toIso -> "2026-06-22T01:26:52.000Z"
    expect(result.postedAt).toBe("2026-06-22T01:26:52.000Z");
  });

  it("maps postedAt for the no-salary job", () => {
    const result = mapJobicy(RAW_NO_SALARY);
    expect(result.postedAt).toBe("2026-06-22T01:31:41.000Z");
  });

  it("handles missing jobGeo as null location", () => {
    const raw: JobicyJob = { ...RAW_WITH_SALARY, jobGeo: undefined };
    expect(mapJobicy(raw).location).toBeNull();
  });

  it("handles empty jobIndustry array: tags=[] category=null", () => {
    const raw: JobicyJob = { ...RAW_WITH_SALARY, jobIndustry: [] };
    const result = mapJobicy(raw);
    expect(result.tags).toEqual([]);
    expect(result.category).toBeNull();
  });

  it("handles empty jobType array: employmentType=null", () => {
    const raw: JobicyJob = { ...RAW_WITH_SALARY, jobType: [] };
    expect(mapJobicy(raw).employmentType).toBeNull();
  });

  it("treats salaryMin 0 as null", () => {
    const raw: JobicyJob = { ...RAW_WITH_SALARY, salaryMin: 0, salaryMax: 0 };
    const result = mapJobicy(raw);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
  });
});
