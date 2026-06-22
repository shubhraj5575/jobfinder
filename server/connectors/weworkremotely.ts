import type { Connector, NormalizedJob } from "./types.ts";
import { XMLParser } from "fast-xml-parser";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 JobFinder/1.0";

const FEEDS = [
  "https://weworkremotely.com/categories/remote-programming-jobs.rss",
  "https://weworkremotely.com/categories/remote-design-jobs.rss",
  "https://weworkremotely.com/categories/remote-devops-sysadmin-jobs.rss",
  "https://weworkremotely.com/categories/remote-product-jobs.rss",
  "https://weworkremotely.com/categories/remote-customer-support-jobs.rss",
  "https://weworkremotely.com/categories/remote-sales-and-marketing-jobs.rss",
  "https://weworkremotely.com/categories/remote-management-and-finance-jobs.rss",
];

/** Shape of a single parsed <item> from a WWR RSS feed. */
export interface WwrItem {
  title?: string;
  region?: string | null;
  category?: string;
  /** Present in some feeds (e.g. design), absent in others (e.g. programming). */
  type?: string;
  pubDate?: string;
  guid?: string;
  link?: string;
  description?: string;
}

/** Pure map: one parsed WWR RSS <item> → unified NormalizedJob shape. */
export function mapWeworkremotely(item: WwrItem): NormalizedJob {
  const rawTitle = item.title?.trim() ?? "";
  const colonIdx = rawTitle.indexOf(": ");
  const company = colonIdx >= 0 ? rawTitle.slice(0, colonIdx).trim() : "";
  const title = colonIdx >= 0 ? rawTitle.slice(colonIdx + 2).trim() : rawTitle;

  // RFC-822 date → ISO-8601 UTC. Do NOT use toIso() — it appends "Z" to strings
  // without a timezone, which mishandles RFC-822 inputs like "Thu, 04 Jun 2026 16:08:35 +0000".
  const rawDate = item.pubDate;
  let postedAt: string | null = null;
  if (rawDate) {
    const d = new Date(rawDate);
    postedAt = Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  return {
    source: "weworkremotely",
    sourceId: item.guid || item.link || "",
    title,
    company,
    location: item.region ?? null,
    remote: true,
    tags: [],
    category: item.category || null,
    employmentType: item.type || null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: item.link || item.guid || "",
    description: item.description || null,
    postedAt,
  };
}

/** Fetch a single RSS feed URL and return parsed items. Throws on network/parse error. */
async function fetchFeed(url: string): Promise<WwrItem[]> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    throw new Error(`WWR feed ${url} responded with HTTP ${res.status}`);
  }
  const xml = await res.text();
  const parser = new XMLParser();
  const parsed = parser.parse(xml) as {
    rss?: { channel?: { item?: WwrItem | WwrItem[] } };
  };
  const raw = parsed?.rss?.channel?.item;
  if (!raw) return [];
  // fast-xml-parser returns a single object (not array) when there's only one item
  return Array.isArray(raw) ? raw : [raw];
}

export const weworkremotely: Connector = {
  name: "weworkremotely",
  label: "We Work Remotely",
  enabled: () => true,
  async fetch() {
    const seen = new Set<string>();
    const jobs: NormalizedJob[] = [];

    await Promise.allSettled(
      FEEDS.map(async (url) => {
        try {
          const items = await fetchFeed(url);
          for (const item of items) {
            const key = item.guid || item.link || "";
            if (key && seen.has(key)) continue;
            if (key) seen.add(key);
            jobs.push(mapWeworkremotely(item));
          }
        } catch (err) {
          // One failing feed must not abort the rest
          console.warn(`[weworkremotely] skipping feed ${url}:`, (err as Error).message);
        }
      })
    );

    return jobs;
  },
};
