import { describe, it, expect } from "vitest";
import { mapRemoteOK } from "./remoteok.ts";
import type { RemoteOKJob } from "./remoteok.ts";

// Realistic sample from live API probe (2026-06-22)
const SAMPLE_JOB: RemoteOKJob = {
  slug: "remote-research-and-quality-assistant-cvausa-1133812",
  id: "1133812",
  epoch: 1782021740,
  date: "2026-06-21T06:02:20+00:00",
  company: "Cardiovascular Associates of America - CVAUSA",
  company_logo: "",
  position: "Research and Quality Assistant",
  tags: ["design", "video", "exec", "content writing", "quality assurance"],
  description: "Posted 12:00:00 AM. Research...<br/>Please mention the word WINNABLE.",
  location: "",
  apply_url: "https://remoteOK.com/remote-jobs/remote-research-and-quality-assistant-cvausa-1133812",
  salary_min: 0,
  salary_max: 0,
  logo: "",
  url: "https://remoteOK.com/remote-jobs/remote-research-and-quality-assistant-cvausa-1133812",
};

const SAMPLE_JOB_WITH_SALARY: RemoteOKJob = {
  ...SAMPLE_JOB,
  id: "9990001",
  salary_min: 80000,
  salary_max: 120000,
};

const SAMPLE_JOB_WITH_LOCATION: RemoteOKJob = {
  ...SAMPLE_JOB,
  id: "9990002",
  location: "USA Only",
};

// Metadata element (index 0) from RemoteOK API — not a job
const METADATA_ELEMENT = {
  last_updated: 1782093903,
  legal: "API Terms of Service: Please link back...",
};

describe("mapRemoteOK", () => {
  it("maps core fields correctly", () => {
    const job = mapRemoteOK(SAMPLE_JOB);

    expect(job.source).toBe("remoteok");
    expect(job.sourceId).toBe("1133812");
    expect(job.title).toBe("Research and Quality Assistant");
    expect(job.company).toBe("Cardiovascular Associates of America - CVAUSA");
    expect(job.url).toBe(
      "https://remoteOK.com/remote-jobs/remote-research-and-quality-assistant-cvausa-1133812"
    );
  });

  it("always sets remote: true (RemoteOK is all-remote)", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    expect(job.remote).toBe(true);
  });

  it("maps date field to exact ISO-8601 UTC string", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    // date "2026-06-21T06:02:20+00:00" → toIso returns UTC ISO string
    expect(job.postedAt).toBe("2026-06-21T06:02:20.000Z");
  });

  it("maps tags array", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    expect(job.tags).toEqual([
      "design",
      "video",
      "exec",
      "content writing",
      "quality assurance",
    ]);
  });

  it("defaults tags to [] when missing", () => {
    const raw: RemoteOKJob = { ...SAMPLE_JOB, tags: undefined as unknown as string[] };
    const job = mapRemoteOK(raw);
    expect(job.tags).toEqual([]);
  });

  it("treats salary_min/salary_max of 0 as null", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.salaryCurrency).toBeNull();
    expect(job.salaryRaw).toBeNull();
  });

  it("maps salary fields when non-zero, currency defaults to USD", () => {
    const job = mapRemoteOK(SAMPLE_JOB_WITH_SALARY);
    expect(job.salaryMin).toBe(80000);
    expect(job.salaryMax).toBe(120000);
    expect(job.salaryCurrency).toBe("USD");
    expect(job.salaryRaw).toBeNull();
  });

  it("treats empty string location as null", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    expect(job.location).toBeNull();
  });

  it("maps non-empty location", () => {
    const job = mapRemoteOK(SAMPLE_JOB_WITH_LOCATION);
    expect(job.location).toBe("USA Only");
  });

  it("stores description as-is (may be HTML)", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    expect(job.description).toBe(
      "Posted 12:00:00 AM. Research...<br/>Please mention the word WINNABLE."
    );
  });

  it("sets category and employmentType to null (no fields from API)", () => {
    const job = mapRemoteOK(SAMPLE_JOB);
    expect(job.category).toBeNull();
    expect(job.employmentType).toBeNull();
  });
});

describe("remoteok connector (fetch behavior)", () => {
  it("skips the first metadata element (index 0) from the API array", async () => {
    // Import dynamically so we can mock the module
    const { vi } = await import("vitest");
    const httpModule = await import("./http.ts");

    // The API returns [metadata, job1, job2, ...]
    // fetch() must slice(1) to drop the metadata element
    const fakeApiResponse = [
      METADATA_ELEMENT, // index 0: legal/metadata notice — must be EXCLUDED
      SAMPLE_JOB,       // index 1: real job — must be INCLUDED
      SAMPLE_JOB_WITH_SALARY, // index 2: real job — must be INCLUDED
    ];

    vi.spyOn(httpModule, "fetchJson").mockResolvedValueOnce(fakeApiResponse);

    const { remoteok } = await import("./remoteok.ts");
    const results = await remoteok.fetch();

    expect(results).toHaveLength(2);
    expect(results[0].sourceId).toBe("1133812");
    expect(results[1].sourceId).toBe("9990001");

    vi.restoreAllMocks();
  });

  it("enabled() returns true (keyless connector)", async () => {
    const { remoteok } = await import("./remoteok.ts");
    expect(remoteok.enabled()).toBe(true);
  });

  it("name and label are correct", async () => {
    const { remoteok } = await import("./remoteok.ts");
    expect(remoteok.name).toBe("remoteok");
    expect(remoteok.label).toBe("RemoteOK");
  });
});
