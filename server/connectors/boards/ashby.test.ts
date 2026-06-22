import { describe, it, expect } from "vitest";
import { mapAshbyJob } from "./ashby.ts";
import type { AshbyJob } from "./ashby.ts";

// ---------------------------------------------------------------------------
// Realistic base fixture — mirrors a real OpenAI Ashby posting (fields pruned)
// ---------------------------------------------------------------------------
const BASE_JOB: AshbyJob = {
  id: "8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3",
  title: "Technical Program Manager, Compute Infrastructure",
  department: "Technical Program Management",
  team: "Technical Program Management",
  employmentType: "FullTime",
  location: "San Francisco",
  secondaryLocations: [],
  publishedAt: "2026-03-12T16:38:15.322+00:00",
  isListed: true,
  isRemote: null,
  workplaceType: null,
  address: {
    postalAddress: {
      addressRegion: "California",
      addressCountry: "United States",
      addressLocality: "San Francisco",
    },
  },
  jobUrl: "https://jobs.ashbyhq.com/openai/8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3",
  applyUrl:
    "https://jobs.ashbyhq.com/openai/8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3/application",
  descriptionHtml: "<p>About the role.</p>",
  descriptionPlain: "About the role.",
};

// ---------------------------------------------------------------------------
// Core field mapping
// ---------------------------------------------------------------------------
describe("mapAshbyJob — core fields", () => {
  it("maps source, sourceId, title, url correctly", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.source).toBe("ashby");
    expect(job.sourceId).toBe("8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3");
    expect(job.title).toBe("Technical Program Manager, Compute Infrastructure");
    expect(job.url).toBe(
      "https://jobs.ashbyhq.com/openai/8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3"
    );
  });

  it("uses passed label as company", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.company).toBe("OpenAI");
  });

  it("maps location correctly", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.location).toBe("San Francisco");
  });

  it("maps null location to null", () => {
    const job = mapAshbyJob({ ...BASE_JOB, location: "" }, "OpenAI");
    expect(job.location).toBeNull();
  });

  it("maps employmentType", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.employmentType).toBe("FullTime");
  });

  it("maps null employmentType to null", () => {
    const job = mapAshbyJob({ ...BASE_JOB, employmentType: null }, "OpenAI");
    expect(job.employmentType).toBeNull();
  });

  it("maps category from department", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.category).toBe("Technical Program Management");
  });

  it("maps null department to null category", () => {
    const job = mapAshbyJob({ ...BASE_JOB, department: null }, "OpenAI");
    expect(job.category).toBeNull();
  });

  it("maps tags to empty array", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.tags).toEqual([]);
  });

  it("maps all salary fields to null", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.salaryCurrency).toBeNull();
    expect(job.salaryRaw).toBeNull();
  });

  it("maps descriptionHtml as description", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.description).toBe("<p>About the role.</p>");
  });

  it("falls back to null when descriptionHtml is absent", () => {
    const job = mapAshbyJob(
      { ...BASE_JOB, descriptionHtml: undefined },
      "OpenAI"
    );
    expect(job.description).toBeNull();
  });

  it("falls back to applyUrl when jobUrl is absent", () => {
    const job = mapAshbyJob({ ...BASE_JOB, jobUrl: undefined }, "OpenAI");
    expect(job.url).toBe(
      "https://jobs.ashbyhq.com/openai/8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3/application"
    );
  });
});

// ---------------------------------------------------------------------------
// postedAt — exact ISO with milliseconds preserved
// ---------------------------------------------------------------------------
describe("mapAshbyJob — postedAt", () => {
  it("converts publishedAt ISO with tz+ms to UTC ISO including ms", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    // "2026-03-12T16:38:15.322+00:00" → toIso preserves ms → "2026-03-12T16:38:15.322Z"
    expect(job.postedAt).toBe("2026-03-12T16:38:15.322Z");
  });

  it("converts publishedAt with non-UTC offset correctly", () => {
    const job = mapAshbyJob(
      { ...BASE_JOB, publishedAt: "2026-05-23T02:00:50.464+00:00" },
      "OpenAI"
    );
    expect(job.postedAt).toBe("2026-05-23T02:00:50.464Z");
  });

  it("returns null for missing publishedAt", () => {
    const job = mapAshbyJob({ ...BASE_JOB, publishedAt: undefined }, "OpenAI");
    expect(job.postedAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Remote detection — each OR-clause tested in isolation
// ---------------------------------------------------------------------------
describe("mapAshbyJob — remote detection", () => {
  // Clause (a): isRemote=true is sufficient even when workplaceType is OnSite
  it("remote=true when isRemote:true regardless of workplaceType", () => {
    const job = mapAshbyJob(
      { ...BASE_JOB, isRemote: true, workplaceType: "OnSite" },
      "OpenAI"
    );
    expect(job.remote).toBe(true);
  });

  // Clause (b): workplaceType='Remote' alone makes it remote
  it("remote=true when workplaceType:Remote and isRemote:false", () => {
    const job = mapAshbyJob(
      { ...BASE_JOB, isRemote: false, workplaceType: "Remote" },
      "OpenAI"
    );
    expect(job.remote).toBe(true);
  });

  // Clause (c): /remote/i in location makes it remote
  it("remote=true when location contains 'Remote' string and isRemote:false+workplaceType:OnSite", () => {
    const job = mapAshbyJob(
      {
        ...BASE_JOB,
        isRemote: false,
        workplaceType: "OnSite",
        location: "Remote - US",
      },
      "OpenAI"
    );
    expect(job.remote).toBe(true);
  });

  // Clause (c): case-insensitive
  it("remote=true when location contains 'remote' (lowercase)", () => {
    const job = mapAshbyJob(
      {
        ...BASE_JOB,
        isRemote: false,
        workplaceType: null,
        location: "worldwide remote",
      },
      "OpenAI"
    );
    expect(job.remote).toBe(true);
  });

  // Negative case: none of the conditions met
  it("remote=false when isRemote:false, workplaceType:OnSite, location has no remote", () => {
    const job = mapAshbyJob(
      {
        ...BASE_JOB,
        isRemote: false,
        workplaceType: "OnSite",
        location: "San Francisco",
      },
      "OpenAI"
    );
    expect(job.remote).toBe(false);
  });

  // Null isRemote with null workplaceType and no remote in location → false
  it("remote=false when isRemote:null, workplaceType:null, location:San Francisco", () => {
    const job = mapAshbyJob(BASE_JOB, "OpenAI");
    expect(job.remote).toBe(false);
  });

  // Null isRemote with null location
  it("remote=false when isRemote:null and location is empty string", () => {
    const job = mapAshbyJob(
      { ...BASE_JOB, isRemote: null, workplaceType: null, location: "" },
      "OpenAI"
    );
    expect(job.remote).toBe(false);
  });
});
