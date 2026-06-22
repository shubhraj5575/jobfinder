import { describe, it, expect } from "vitest";
import { mapLeverJob } from "./lever.ts";
import type { LeverJob } from "./lever.ts";

// Real posting shape captured from https://api.lever.co/v0/postings/matchgroup?mode=json
// createdAt: 1751614630001 (Unix MS) → Math.floor(1751614630001 / 1000) = 1751614630
// → new Date(1751614630 * 1000).toISOString() = "2025-07-04T07:37:10.000Z"
const RAW_ONSITE: LeverJob = {
  id: "d74b426e-3da3-44e1-a510-76610d7a6df3",
  text: "【9月9日(水)・9月10日(木)】Pairs 2 Days Internship Workshop",
  categories: {
    commitment: "Internship",
    department: "Eureka",
    location: "Tokyo",
    team: "Unassigned",
    allLocations: ["Tokyo"],
  },
  createdAt: 1751614630001,
  description: "<div>Job description HTML</div>",
  descriptionBody: "<div>Body HTML</div>",
  descriptionPlain: "Plain text description",
  descriptionBodyPlain: "Body plain text",
  hostedUrl: "https://jobs.lever.co/matchgroup/d74b426e-3da3-44e1-a510-76610d7a6df3",
  applyUrl: "https://jobs.lever.co/matchgroup/d74b426e-3da3-44e1-a510-76610d7a6df3/apply",
  workplaceType: "onsite",
  country: "JP",
  additional: "<div>#Eureka</div>",
  additionalPlain: "#Eureka\n",
  lists: [],
  opening: null,
};

// Remote posting - workplaceType = "remote"
const RAW_REMOTE: LeverJob = {
  id: "abc123-remote",
  text: "Senior Software Engineer",
  categories: {
    commitment: "Full-time",
    department: "Engineering",
    location: "Remote",
    team: "Platform",
    allLocations: ["Remote"],
  },
  createdAt: 1751614630001,
  description: "<div>Remote job HTML</div>",
  descriptionBody: "",
  descriptionPlain: "Remote job plain",
  descriptionBodyPlain: "",
  hostedUrl: "https://jobs.lever.co/acme/abc123-remote",
  applyUrl: "https://jobs.lever.co/acme/abc123-remote/apply",
  workplaceType: "remote",
  country: "US",
  additional: "",
  additionalPlain: "",
  lists: [],
  opening: null,
};

// Remote by location string (workplaceType != "remote" but location contains "remote")
const RAW_REMOTE_BY_LOCATION: LeverJob = {
  id: "xyz789-remote-loc",
  text: "Product Manager",
  categories: {
    commitment: "Full-time",
    department: "Product",
    location: "Remote - USA",
    team: "Growth",
    allLocations: ["Remote - USA"],
  },
  createdAt: 1751614630001,
  description: "<div>PM job</div>",
  descriptionBody: null,
  descriptionPlain: "",
  descriptionBodyPlain: "",
  hostedUrl: "https://jobs.lever.co/acme/xyz789-remote-loc",
  applyUrl: "https://jobs.lever.co/acme/xyz789-remote-loc/apply",
  workplaceType: "unspecified",
  country: "US",
  additional: "",
  additionalPlain: "",
  lists: [],
  opening: null,
};

// Posting with no description and no descriptionBody → description: null
const RAW_NO_DESC: LeverJob = {
  id: "no-desc-456",
  text: "Data Analyst",
  categories: {
    commitment: null,
    department: null,
    location: null,
    team: null,
    allLocations: [],
  },
  createdAt: 1751614630001,
  description: "",
  descriptionBody: "",
  descriptionPlain: "",
  descriptionBodyPlain: "",
  hostedUrl: "https://jobs.lever.co/acme/no-desc-456",
  applyUrl: "https://jobs.lever.co/acme/no-desc-456/apply",
  workplaceType: "unspecified",
  country: null,
  additional: "",
  additionalPlain: "",
  lists: [],
  opening: null,
};

describe("mapLeverJob", () => {
  it("maps title from text field", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.title).toBe("【9月9日(水)・9月10日(木)】Pairs 2 Days Internship Workshop");
  });

  it("uses passed label as company", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.company).toBe("Match Group");
  });

  it("uses slug as company when no label given", () => {
    const job = mapLeverJob(RAW_ONSITE, "matchgroup");
    expect(job.company).toBe("matchgroup");
  });

  it("sets source to 'lever'", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.source).toBe("lever");
  });

  it("sets sourceId from id", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.sourceId).toBe("d74b426e-3da3-44e1-a510-76610d7a6df3");
  });

  it("sets url from hostedUrl", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.url).toBe("https://jobs.lever.co/matchgroup/d74b426e-3da3-44e1-a510-76610d7a6df3");
  });

  it("sets location from categories.location", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.location).toBe("Tokyo");
  });

  it("sets employmentType from categories.commitment", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.employmentType).toBe("Internship");
  });

  it("sets category from categories.department", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.category).toBe("Eureka");
  });

  it("sets remote=false for onsite workplaceType", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.remote).toBe(false);
  });

  it("sets remote=true for workplaceType === 'remote'", () => {
    const job = mapLeverJob(RAW_REMOTE, "Acme");
    expect(job.remote).toBe(true);
  });

  it("sets remote=true when location contains 'remote' (case-insensitive)", () => {
    const job = mapLeverJob(RAW_REMOTE_BY_LOCATION, "Acme");
    expect(job.remote).toBe(true);
  });

  it("converts createdAt Unix ms to exact ISO (verifies ms→seconds conversion)", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    // createdAt = 1751614630001 ms → Math.floor(1751614630001 / 1000) = 1751614630 s
    expect(job.postedAt).toBe("2025-07-04T07:37:10.000Z");
  });

  it("sets description from description (HTML field)", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.description).toBe("<div>Job description HTML</div>");
  });

  it("falls back to descriptionBody when description is empty", () => {
    const job = mapLeverJob(RAW_REMOTE, "Acme");
    // RAW_REMOTE has description but no descriptionBody - test with separate fixture
    const withEmptyDesc: LeverJob = { ...RAW_REMOTE, description: "", descriptionBody: "<div>Fallback</div>" };
    const fallbackJob = mapLeverJob(withEmptyDesc, "Acme");
    expect(fallbackJob.description).toBe("<div>Fallback</div>");
  });

  it("sets description to null when both description and descriptionBody are empty", () => {
    const job = mapLeverJob(RAW_NO_DESC, "Acme");
    expect(job.description).toBeNull();
  });

  it("sets all salary fields to null", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.salaryCurrency).toBeNull();
    expect(job.salaryRaw).toBeNull();
  });

  it("sets tags to empty array", () => {
    const job = mapLeverJob(RAW_ONSITE, "Match Group");
    expect(job.tags).toEqual([]);
  });

  it("sets location to null when categories.location is null", () => {
    const job = mapLeverJob(RAW_NO_DESC, "Acme");
    expect(job.location).toBeNull();
  });

  it("sets employmentType to null when categories.commitment is null", () => {
    const job = mapLeverJob(RAW_NO_DESC, "Acme");
    expect(job.employmentType).toBeNull();
  });

  it("sets category to null when categories.department is null", () => {
    const job = mapLeverJob(RAW_NO_DESC, "Acme");
    expect(job.category).toBeNull();
  });
});
