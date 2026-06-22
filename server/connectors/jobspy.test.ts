import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mapJobSpyRecord,
  makeJobSpyConnector,
  type JobSpyRecord,
  type ScrapeEnvelope,
  type RunScrape,
} from "./jobspy.ts";
import type { BoardConfig, JobSpyRuntimeConfig } from "./jobspy.config.ts";
import { createDb, type DbBundle } from "../db/index.ts";
import { refresh } from "../services/refresh.ts";
import { searchJobs } from "../services/search.ts";

// ---- Realistic raw records (from live JobSpy smoke, 2026-06-22) ----

// Indeed / India, no salary (date_posted is a date-only ISO string from scrape.py)
const INDIA_NO_SALARY: JobSpyRecord = {
  id: "in-db7fa246fa97e08b",
  site: "indeed",
  job_url: "https://in.indeed.com/viewjob?jk=db7fa246fa97e08b",
  job_url_direct: "https://careers.nike.com/x/job/R-86379",
  title: "Director, Software Engineering - ITC",
  company: "NIKE",
  location: "KA, IN",
  date_posted: "2026-06-22",
  job_type: "fulltime",
  salary_source: null,
  interval: null,
  min_amount: null,
  max_amount: null,
  currency: null,
  is_remote: false,
  job_level: null,
  job_function: null,
  description: "Lead the engineering excellence team.",
  skills: null,
  company_industry: null,
};

// Indeed / US, yearly salary (min/max are floats; interval == "yearly")
const US_YEARLY: JobSpyRecord = {
  id: "in-88848ec98ccae18b",
  site: "indeed",
  job_url: "https://www.indeed.com/viewjob?jk=88848ec98ccae18b",
  title: "Senior Product Manager",
  company: "Acme",
  location: "Austin, TX, US",
  date_posted: "2026-06-20T00:00:00",
  job_type: "fulltime",
  salary_source: "direct_data",
  interval: "yearly",
  min_amount: 119000.0,
  max_amount: 206000.0,
  currency: "USD",
  is_remote: true,
  job_level: "senior",
  job_function: "Product Management",
  description: "Own the roadmap.",
  skills: ["Roadmapping", "SQL"],
  company_industry: "Software",
};

describe("mapJobSpyRecord", () => {
  it("uses the board name as the source (one source per board)", () => {
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "indeed").source).toBe("indeed");
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "naukri").source).toBe("naukri");
  });

  it("maps sourceId from the JobSpy id", () => {
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "indeed").sourceId).toBe(
      "in-db7fa246fa97e08b"
    );
  });

  it("maps title, company, url, location, description", () => {
    const r = mapJobSpyRecord(INDIA_NO_SALARY, "indeed");
    expect(r.title).toBe("Director, Software Engineering - ITC");
    expect(r.company).toBe("NIKE");
    expect(r.url).toBe("https://in.indeed.com/viewjob?jk=db7fa246fa97e08b");
    expect(r.location).toBe("KA, IN");
    expect(r.description).toBe("Lead the engineering excellence team.");
  });

  it("maps employmentType from job_type", () => {
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "indeed").employmentType).toBe(
      "fulltime"
    );
  });

  it("maps employmentType to null when job_type is null", () => {
    const raw = { ...INDIA_NO_SALARY, job_type: null };
    expect(mapJobSpyRecord(raw, "indeed").employmentType).toBeNull();
  });

  it("yearly interval -> salaryMin/Max + currency, salaryRaw null", () => {
    const r = mapJobSpyRecord(US_YEARLY, "indeed");
    expect(r.salaryMin).toBe(119000);
    expect(r.salaryMax).toBe(206000);
    expect(r.salaryCurrency).toBe("USD");
    expect(r.salaryRaw).toBeNull();
  });

  it("non-yearly interval -> min/max null, salaryRaw formatted", () => {
    const raw: JobSpyRecord = {
      ...US_YEARLY,
      interval: "hourly",
      min_amount: 50,
      max_amount: 70,
      currency: "USD",
    };
    const r = mapJobSpyRecord(raw, "indeed");
    expect(r.salaryMin).toBeNull();
    expect(r.salaryMax).toBeNull();
    expect(r.salaryCurrency).toBeNull();
    expect(r.salaryRaw).toContain("50");
    expect(r.salaryRaw).toContain("70");
    expect(r.salaryRaw).toContain("hourly");
  });

  it("no salary -> all salary fields null", () => {
    const r = mapJobSpyRecord(INDIA_NO_SALARY, "indeed");
    expect(r.salaryMin).toBeNull();
    expect(r.salaryMax).toBeNull();
    expect(r.salaryCurrency).toBeNull();
    expect(r.salaryRaw).toBeNull();
  });

  it("remote: trusts is_remote === true", () => {
    expect(mapJobSpyRecord(US_YEARLY, "indeed").remote).toBe(true);
  });

  it("remote: trusts is_remote === false", () => {
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "indeed").remote).toBe(false);
  });

  it("remote: infers from text when is_remote is null", () => {
    const remoteByLoc = { ...INDIA_NO_SALARY, is_remote: null, location: "Remote, IN" };
    const notRemote = { ...INDIA_NO_SALARY, is_remote: null, location: "KA, IN" };
    expect(mapJobSpyRecord(remoteByLoc, "indeed").remote).toBe(true);
    expect(mapJobSpyRecord(notRemote, "indeed").remote).toBe(false);
  });

  it("maps tags from skills array; [] when null", () => {
    expect(mapJobSpyRecord(US_YEARLY, "indeed").tags).toEqual([
      "Roadmapping",
      "SQL",
    ]);
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "indeed").tags).toEqual([]);
  });

  it("maps category from job_function, falling back to company_industry", () => {
    expect(mapJobSpyRecord(US_YEARLY, "indeed").category).toBe(
      "Product Management"
    );
    const noFunc = { ...US_YEARLY, job_function: null };
    expect(mapJobSpyRecord(noFunc, "indeed").category).toBe("Software");
  });

  it("maps postedAt via toIso for a date-only string", () => {
    expect(mapJobSpyRecord(INDIA_NO_SALARY, "indeed").postedAt).toBe(
      "2026-06-22T00:00:00.000Z"
    );
  });

  it("maps postedAt via toIso for a full datetime string", () => {
    expect(mapJobSpyRecord(US_YEARLY, "indeed").postedAt).toBe(
      "2026-06-20T00:00:00.000Z"
    );
  });

  it("postedAt is null when date_posted is null", () => {
    const raw = { ...INDIA_NO_SALARY, date_posted: null };
    expect(mapJobSpyRecord(raw, "indeed").postedAt).toBeNull();
  });
});

// ---- Connector factory with injected runScrape ----

const RUNTIME: JobSpyRuntimeConfig = {
  targetRoles: ["AI Product Manager"],
  resultsWanted: 10,
  hoursOld: null,
  timeoutMs: 60000,
  proxies: null,
};

function board(over: Partial<BoardConfig> = {}): BoardConfig {
  return {
    site: "indeed",
    label: "Indeed",
    enabled: true,
    variants: [{ location: "India", countryIndeed: "India", isRemote: false }],
    ...over,
  };
}

function envelope(records: JobSpyRecord[], errors: string[] = []): ScrapeEnvelope {
  return { ok: true, site: "indeed", count: records.length, errors, records };
}

describe("makeJobSpyConnector", () => {
  it("returns mapped records from runScrape", async () => {
    const runScrape: RunScrape = async () => envelope([INDIA_NO_SALARY]);
    const c = makeJobSpyConnector(board(), RUNTIME, {
      runScrape,
      isJobSpyAvailable: () => true,
    });
    const out = await c.fetch();
    expect(out).toHaveLength(1);
    expect(out[0].source).toBe("indeed");
    expect(out[0].sourceId).toBe("in-db7fa246fa97e08b");
  });

  it("keeps records when the envelope also carries per-term errors, and logs them", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const runScrape: RunScrape = async () =>
      envelope([INDIA_NO_SALARY], ["AI Product Manager: 429 rate limited"]);
    const c = makeJobSpyConnector(board(), RUNTIME, {
      runScrape,
      isJobSpyAvailable: () => true,
    });
    const out = await c.fetch();
    expect(out).toHaveLength(1);
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.flat().join(" ")).toContain("[jobspy:indeed]");
    spy.mockRestore();
  });

  it("rejects when runScrape throws (catastrophic subprocess failure)", async () => {
    const runScrape: RunScrape = async () => {
      throw new Error("python not found");
    };
    const c = makeJobSpyConnector(board(), RUNTIME, {
      runScrape,
      isJobSpyAvailable: () => true,
    });
    await expect(c.fetch()).rejects.toThrow("python not found");
  });

  it("returns [] when runScrape returns no records", async () => {
    const runScrape: RunScrape = async () => envelope([]);
    const c = makeJobSpyConnector(board(), RUNTIME, {
      runScrape,
      isJobSpyAvailable: () => true,
    });
    expect(await c.fetch()).toEqual([]);
  });

  it("runs every variant and concatenates, de-duping by sourceId", async () => {
    const calls: boolean[] = [];
    const runScrape: RunScrape = async (input) => {
      calls.push(input.is_remote);
      // both variants surface the same posting once -> should collapse to 1
      return envelope([INDIA_NO_SALARY]);
    };
    const c = makeJobSpyConnector(
      board({
        variants: [
          { location: "India", countryIndeed: "India", isRemote: false },
          { location: "Remote", countryIndeed: "India", isRemote: true },
        ],
      }),
      RUNTIME,
      { runScrape, isJobSpyAvailable: () => true }
    );
    const out = await c.fetch();
    expect(calls).toEqual([false, true]);
    expect(out).toHaveLength(1);
  });

  it("passes targetRoles as search_terms and google template per variant", async () => {
    let captured: any;
    const runScrape: RunScrape = async (input) => {
      captured = input;
      return envelope([]);
    };
    const c = makeJobSpyConnector(
      board({
        site: "google",
        label: "Google",
        variants: [
          {
            location: "India",
            countryIndeed: "India",
            isRemote: false,
            googleSearchTerm: "{term} jobs in India",
          },
        ],
      }),
      RUNTIME,
      { runScrape, isJobSpyAvailable: () => true }
    );
    await c.fetch();
    expect(captured.site).toBe("google");
    expect(captured.search_terms).toEqual(["AI Product Manager"]);
    expect(captured.google_search_term).toBe("{term} jobs in India");
  });
});

describe("makeJobSpyConnector enabled() gating", () => {
  it("is enabled when JobSpy is available and the board flag is on", () => {
    const c = makeJobSpyConnector(board({ enabled: true }), RUNTIME, {
      runScrape: async () => envelope([]),
      isJobSpyAvailable: () => true,
    });
    expect(c.enabled()).toBe(true);
  });

  it("is disabled when the board flag is off", () => {
    const c = makeJobSpyConnector(board({ enabled: false }), RUNTIME, {
      runScrape: async () => envelope([]),
      isJobSpyAvailable: () => true,
    });
    expect(c.enabled()).toBe(false);
  });

  it("is disabled when JobSpy is not installed", () => {
    const c = makeJobSpyConnector(board({ enabled: true }), RUNTIME, {
      runScrape: async () => envelope([]),
      isJobSpyAvailable: () => false,
    });
    expect(c.enabled()).toBe(false);
  });
});

describe("cross-board collapse via refresh + searchJobs", () => {
  let bundle: DbBundle;
  beforeEach(async () => {
    bundle = await createDb(":memory:");
  });

  it("collapses the same company+title from two boards into one group", async () => {
    const shared = {
      title: "AI Product Manager",
      company: "Acme",
      date_posted: "2026-06-20T00:00:00",
      job_type: "fulltime",
      is_remote: false,
      interval: null,
      min_amount: null,
      max_amount: null,
      currency: null,
      salary_source: null,
      skills: null,
      job_level: null,
      job_function: null,
      company_industry: null,
      location: "Bengaluru, IN",
      description: "Build AI products.",
    };
    const indeed = makeJobSpyConnector(board({ site: "indeed", label: "Indeed" }), RUNTIME, {
      runScrape: async () =>
        envelope([{ ...shared, id: "in-1", site: "indeed", job_url: "https://in.indeed.com/viewjob?jk=1" }]),
      isJobSpyAvailable: () => true,
    });
    const naukri = makeJobSpyConnector(board({ site: "naukri", label: "Naukri" }), RUNTIME, {
      runScrape: async () =>
        envelope([{ ...shared, id: "nk-1", site: "naukri", job_url: "https://www.naukri.com/job-listings-1" }]),
      isJobSpyAvailable: () => true,
    });

    await refresh(bundle.db, { connectors: [indeed, naukri] });

    const res = await searchJobs(bundle.db, {});
    expect(res.total).toBe(1);
    expect(res.jobs).toHaveLength(1);
    expect([...res.jobs[0].sources].sort()).toEqual(["indeed", "naukri"]);
  });
});
