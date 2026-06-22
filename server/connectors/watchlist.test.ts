import { describe, it, expect } from "vitest";
import { fetchWatchlist, type WatchlistRow, type BoardFetchers } from "./watchlist.ts";
import type { NormalizedJob } from "./types.ts";

function job(source: string, sourceId: string): NormalizedJob {
  return {
    source,
    sourceId,
    title: "Engineer",
    company: "Acme",
    location: null,
    remote: true,
    tags: [],
    category: null,
    employmentType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: `https://x/${sourceId}`,
    description: null,
    postedAt: null,
  };
}

describe("fetchWatchlist", () => {
  it("dispatches each row to its board fetcher with slug + label, concatenating results", async () => {
    const calls: string[] = [];
    const fetchers: BoardFetchers = {
      greenhouse: async (slug, label) => {
        calls.push(`gh:${slug}:${label}`);
        return [job("greenhouse", "g1")];
      },
      ashby: async (slug, label) => {
        calls.push(`ashby:${slug}:${label}`);
        return [job("ashby", "a1"), job("ashby", "a2")];
      },
      lever: async (slug) => {
        calls.push(`lever:${slug}`);
        return [job("lever", "l1")];
      },
    };
    const rows: WatchlistRow[] = [
      { boardType: "greenhouse", slug: "stripe", label: "Stripe" },
      { boardType: "ashby", slug: "openai", label: "OpenAI" },
      { boardType: "lever", slug: "matchgroup", label: "Match Group" },
    ];

    const out = await fetchWatchlist(rows, fetchers);

    expect(out).toHaveLength(4);
    expect(calls).toEqual(["gh:stripe:Stripe", "ashby:openai:OpenAI", "lever:matchgroup"]);
    expect(out.map((j) => j.source).sort()).toEqual(["ashby", "ashby", "greenhouse", "lever"]);
  });

  it("isolates a failing board: one throwing fetcher does not abort the others", async () => {
    const fetchers: BoardFetchers = {
      greenhouse: async () => {
        throw new Error("404 bad slug");
      },
      ashby: async () => [job("ashby", "a1")],
      lever: async () => [],
    };
    const rows: WatchlistRow[] = [
      { boardType: "greenhouse", slug: "nope", label: null },
      { boardType: "ashby", slug: "openai", label: "OpenAI" },
    ];

    const out = await fetchWatchlist(rows, fetchers);

    expect(out).toHaveLength(1);
    expect(out[0].source).toBe("ashby");
  });

  it("skips rows with an unknown board type", async () => {
    const fetchers: BoardFetchers = {
      greenhouse: async () => [job("greenhouse", "g1")],
      ashby: async () => [],
      lever: async () => [],
    };
    const rows = [
      { boardType: "greenhouse", slug: "stripe", label: "Stripe" },
      { boardType: "bogus" as any, slug: "x", label: null },
    ] as WatchlistRow[];

    const out = await fetchWatchlist(rows, fetchers);
    expect(out).toHaveLength(1);
  });
});
