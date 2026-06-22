import { describe, it, expect } from "vitest";
import { mapWorkingnomads, type WorkingNomadsJob } from "./workingnomads.ts";

const RAW_SAMPLE: WorkingNomadsJob = {
  url: "https://www.workingnomads.com/job/go/1677142/",
  title: "Senior Google Ads Account Manager - Remote (Work From Home)",
  description: "<p>We are a team of hard-working marketers.</p>",
  company_name: "StubGroup",
  category_name: "Marketing",
  tags: "account manager,google ads,client relationship,communication,ecommerce",
  location: "Latin America, Europe, Canada, UK, South Africa",
  pub_date: "2026-06-19T11:34:50-04:00",
};

describe("mapWorkingnomads", () => {
  it("maps all core fields correctly", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);

    expect(job.source).toBe("workingnomads");
    expect(job.sourceId).toBe("1677142");
    expect(job.title).toBe("Senior Google Ads Account Manager - Remote (Work From Home)");
    expect(job.company).toBe("StubGroup");
    expect(job.location).toBe("Latin America, Europe, Canada, UK, South Africa");
    expect(job.remote).toBe(true);
    expect(job.url).toBe("https://www.workingnomads.com/job/go/1677142/");
  });

  it("splits tags on comma and trims whitespace", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);
    expect(job.tags).toEqual([
      "account manager",
      "google ads",
      "client relationship",
      "communication",
      "ecommerce",
    ]);
  });

  it("maps category_name to category", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);
    expect(job.category).toBe("Marketing");
  });

  it("converts pub_date (ISO with -04:00 offset) to UTC ISO-8601", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);
    expect(job.postedAt).toBe("2026-06-19T15:34:50.000Z");
  });

  it("sets all salary fields to null (no salary data)", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.salaryCurrency).toBeNull();
    expect(job.salaryRaw).toBeNull();
  });

  it("sets employmentType to null", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);
    expect(job.employmentType).toBeNull();
  });

  it("maps description (HTML string)", () => {
    const job = mapWorkingnomads(RAW_SAMPLE);
    expect(job.description).toBe("<p>We are a team of hard-working marketers.</p>");
  });

  it("handles empty tags string -> empty array", () => {
    const noTags: WorkingNomadsJob = { ...RAW_SAMPLE, tags: "" };
    const job = mapWorkingnomads(noTags);
    expect(job.tags).toEqual([]);
  });

  it("handles empty location -> null", () => {
    const noLoc: WorkingNomadsJob = { ...RAW_SAMPLE, location: "" };
    const job = mapWorkingnomads(noLoc);
    expect(job.location).toBeNull();
  });

  it("handles missing description -> null", () => {
    const noDesc: WorkingNomadsJob = { ...RAW_SAMPLE, description: "" };
    const job = mapWorkingnomads(noDesc);
    expect(job.description).toBeNull();
  });

  it("derives sourceId from url last path segment", () => {
    const altUrl: WorkingNomadsJob = {
      ...RAW_SAMPLE,
      url: "https://www.workingnomads.com/job/go/9998877/",
    };
    const job = mapWorkingnomads(altUrl);
    expect(job.sourceId).toBe("9998877");
  });
});
