import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { fetchJson } from "./http.ts";
import { adzuna, adzunaSearchUrl, type AdzunaJob } from "./adzuna.ts";
import { TARGET_ROLES } from "./jobspy.config.ts";

vi.mock("./http.ts", () => ({ fetchJson: vi.fn() }));
const mockFetch = vi.mocked(fetchJson);

function job(id: string, title = "Business Analyst"): AdzunaJob {
  return { id, title, redirect_url: `https://www.adzuna.com/details/${id}` };
}

function calledUrls(): URL[] {
  return mockFetch.mock.calls.map((c) => new URL(c[0] as string));
}

beforeEach(() => {
  mockFetch.mockReset();
  process.env.ADZUNA_APP_ID = "test-id";
  process.env.ADZUNA_APP_KEY = "test-key";
  delete process.env.ADZUNA_WHERE;
});

afterAll(() => {
  delete process.env.ADZUNA_APP_ID;
  delete process.env.ADZUNA_APP_KEY;
  delete process.env.ADZUNA_WHERE;
});

describe("adzunaSearchUrl", () => {
  it("targets the role via what= and pins where= when set", () => {
    const url = adzunaSearchUrl({
      id: "a b",
      key: "k&k",
      country: "in",
      what: "Business Analyst",
      where: "India",
      page: 2,
    });
    expect(url).toContain("/jobs/in/search/2?");
    expect(url).toContain("app_id=a%20b");
    expect(url).toContain("app_key=k%26k");
    expect(url).toContain("what=Business%20Analyst");
    expect(url).toContain("where=India");
    expect(url).toContain("results_per_page=50");
  });

  it("omits where= when null", () => {
    const url = adzunaSearchUrl({
      id: "a",
      key: "k",
      country: "us",
      what: "Data Analyst",
      where: null,
      page: 1,
    });
    expect(url).not.toContain("where=");
  });
});

describe("adzuna.enabled", () => {
  it("requires both keys", () => {
    expect(adzuna.enabled()).toBe(true);
    delete process.env.ADZUNA_APP_ID;
    expect(adzuna.enabled()).toBe(false);
  });
});

describe("adzuna.fetch", () => {
  it("queries once per target role and de-dupes overlapping postings", async () => {
    // Every role surfaces the same "shared" posting plus one unique to it.
    mockFetch.mockImplementation(async (url) => {
      const what = new URL(url as string).searchParams.get("what")!;
      return { results: [job("shared"), job(`${what}-only`, what)] };
    });

    const out = await adzuna.fetch();

    // <50 rows per response → no page 2 for any role.
    expect(mockFetch).toHaveBeenCalledTimes(TARGET_ROLES.length);
    expect(calledUrls().map((u) => u.searchParams.get("what"))).toEqual(TARGET_ROLES);
    expect(out.filter((j) => j.sourceId === "shared")).toHaveLength(1);
    expect(out).toHaveLength(1 + TARGET_ROLES.length);
  });

  it("fetches a second page only when the first is full", async () => {
    const fullPage = Array.from({ length: 50 }, (_, i) => job(`p1-${i}`));
    mockFetch.mockImplementation(async (url) => {
      const u = new URL(url as string);
      const what = u.searchParams.get("what");
      const page = Number(u.pathname.split("/").pop());
      if (what === TARGET_ROLES[0]) {
        return { results: page === 1 ? fullPage : [job("p2-only")] };
      }
      return { results: [] };
    });

    const out = await adzuna.fetch();

    // First role paginates (2 calls); the empty roles stop after page 1.
    expect(mockFetch).toHaveBeenCalledTimes(2 + (TARGET_ROLES.length - 1));
    expect(out).toHaveLength(51);
  });

  it("pins every search to ADZUNA_WHERE when set", async () => {
    process.env.ADZUNA_WHERE = "India";
    mockFetch.mockResolvedValue({ results: [] });

    await adzuna.fetch();

    for (const u of calledUrls()) {
      expect(u.searchParams.get("where")).toBe("India");
    }
  });
});
