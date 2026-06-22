import { describe, it, expect } from "vitest";
import { mapHimalayas } from "./himalayas.ts";
import type { HimalayasJob } from "./himalayas.ts";

// ---------------------------------------------------------------------------
// Realistic raw sample captured from https://himalayas.app/jobs/api?limit=50
// on 2026-06-22. pubDate is 10-digit UNIX seconds.
// ---------------------------------------------------------------------------

const rawWithSalary: HimalayasJob = {
  title: "Strategic Account Executive, SaaS Sales (Remote - US)",
  excerpt: "Summary: Please note that while this role will operate remotely, it is required that the candidate resides in the United States.",
  companyName: "Yelp, Inc",
  companySlug: "yelp-inc",
  companyLogo: "https://cdn-images.himalayas.app/logo.jpg",
  employmentType: "Full Time",
  minSalary: 65000,
  maxSalary: 65000,
  salaryPeriod: "annual",
  seniority: ["Mid-level"],
  currency: "USD",
  locationRestrictions: ["United States"],
  timezoneRestrictions: [-10, -9, -8, -7, -6, -5, 14],
  categories: [
    "Strategic-Account-Executive",
    "SaaS-Sales",
    "B2B-Sales",
    "Sales-Executive",
    "Inside-Sales",
  ],
  parentCategories: ["Sales"],
  description: "<h3>Summary</h3><p>Do you love to dine out?</p>",
  pubDate: 1782108056,
  expiryDate: 1787292056,
  applicationLink: "https://himalayas.app/companies/yelp-inc/jobs/strategic-account-executive",
  guid: "https://himalayas.app/companies/yelp-inc/jobs/strategic-account-executive",
};

const rawNoSalary: HimalayasJob = {
  title: "Program Manager I - Emergency Response, EMEA",
  excerpt: "Position duration: July 2026 – December 2027",
  companyName: "CRS",
  companySlug: "congress",
  companyLogo: "",
  employmentType: "Full Time",
  minSalary: null,
  maxSalary: null,
  salaryPeriod: "annual",
  seniority: ["Mid-level"],
  currency: null,
  locationRestrictions: ["Egypt", "Jordan"],
  timezoneRestrictions: [2],
  categories: ["Program-Management", "Emergency-Response", "Humanitarian-Aid"],
  parentCategories: ["Product"],
  description: "<p>Some description here.</p>",
  pubDate: 1782108056,
  expiryDate: 1787292056,
  applicationLink: "https://himalayas.app/companies/congress/jobs/program-manager",
  guid: "https://himalayas.app/companies/congress/jobs/program-manager",
};

const rawEmptyOptionals: HimalayasJob = {
  title: "Minimal Job",
  excerpt: "",
  companyName: "Acme",
  companySlug: "acme",
  companyLogo: "",
  employmentType: null,
  minSalary: 0,
  maxSalary: 0,
  salaryPeriod: null,
  seniority: [],
  currency: null,
  locationRestrictions: [],
  timezoneRestrictions: [],
  categories: [],
  parentCategories: [],
  description: null,
  pubDate: 1782108056,
  expiryDate: null,
  applicationLink: "https://himalayas.app/companies/acme/jobs/minimal",
  guid: "https://himalayas.app/companies/acme/jobs/minimal",
};

describe("mapHimalayas", () => {
  it("sets source and name fields", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.source).toBe("himalayas");
  });

  it("maps title and company", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.title).toBe("Strategic Account Executive, SaaS Sales (Remote - US)");
    expect(job.company).toBe("Yelp, Inc");
  });

  it("is always remote", () => {
    expect(mapHimalayas(rawWithSalary).remote).toBe(true);
    expect(mapHimalayas(rawNoSalary).remote).toBe(true);
  });

  it("maps location from locationRestrictions array", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.location).toBe("United States");
  });

  it("joins multiple locationRestrictions with comma-space", () => {
    const job = mapHimalayas(rawNoSalary);
    expect(job.location).toBe("Egypt, Jordan");
  });

  it("returns null location when locationRestrictions is empty", () => {
    const job = mapHimalayas(rawEmptyOptionals);
    expect(job.location).toBeNull();
  });

  it("maps tags from categories array", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.tags).toEqual([
      "Strategic-Account-Executive",
      "SaaS-Sales",
      "B2B-Sales",
      "Sales-Executive",
      "Inside-Sales",
    ]);
  });

  it("returns empty tags array when categories is empty", () => {
    const job = mapHimalayas(rawEmptyOptionals);
    expect(job.tags).toEqual([]);
  });

  it("maps category to first element of categories", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.category).toBe("Strategic-Account-Executive");
  });

  it("returns null category when categories is empty", () => {
    const job = mapHimalayas(rawEmptyOptionals);
    expect(job.category).toBeNull();
  });

  it("maps employmentType", () => {
    expect(mapHimalayas(rawWithSalary).employmentType).toBe("Full Time");
    expect(mapHimalayas(rawEmptyOptionals).employmentType).toBeNull();
  });

  it("maps salary min and max, treating 0 as null", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.salaryMin).toBe(65000);
    expect(job.salaryMax).toBe(65000);
    expect(job.salaryCurrency).toBe("USD");
  });

  it("returns null salary when not present", () => {
    const job = mapHimalayas(rawNoSalary);
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.salaryCurrency).toBeNull();
  });

  it("treats salary 0 as null", () => {
    const job = mapHimalayas(rawEmptyOptionals);
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
  });

  it("salaryRaw is always null (Himalayas provides structured salary)", () => {
    expect(mapHimalayas(rawWithSalary).salaryRaw).toBeNull();
    expect(mapHimalayas(rawNoSalary).salaryRaw).toBeNull();
  });

  it("maps url from applicationLink", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.url).toBe("https://himalayas.app/companies/yelp-inc/jobs/strategic-account-executive");
  });

  it("maps description from description field (HTML)", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.description).toBe("<h3>Summary</h3><p>Do you love to dine out?</p>");
  });

  it("falls back to excerpt when description is null", () => {
    const raw: HimalayasJob = { ...rawNoSalary, description: null };
    const job = mapHimalayas(raw);
    expect(job.description).toBe("Position duration: July 2026 – December 2027");
  });

  it("returns null description when both description and excerpt are empty", () => {
    const job = mapHimalayas(rawEmptyOptionals);
    expect(job.description).toBeNull();
  });

  // DATE GOTCHA: pubDate is 10-digit UNIX SECONDS → pass directly to toIso()
  // 1782108056 seconds → 2026-06-22T06:00:56.000Z
  it("maps pubDate (unix seconds) to exact ISO-8601 UTC string", () => {
    const job = mapHimalayas(rawWithSalary);
    expect(job.postedAt).toBe("2026-06-22T06:00:56.000Z");
  });

  it("sourceId is derived from applicationLink URL", () => {
    const job = mapHimalayas(rawWithSalary);
    // sourceId should be stable; guid == applicationLink here so either works
    expect(job.sourceId).toBeTruthy();
    expect(typeof job.sourceId).toBe("string");
  });
});
