import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";
import { TARGET_ROLES } from "./jobspy.config.ts";

export interface AdzunaJob {
  id: string | number;
  title: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  created?: string;
  redirect_url: string;
  description?: string;
  salary_min?: number;
  salary_max?: number;
  category?: { label?: string };
  contract_time?: string;
}

interface AdzunaResponse {
  results: AdzunaJob[];
}

const CURRENCY_BY_COUNTRY: Record<string, string> = {
  gb: "GBP",
  us: "USD",
  ca: "CAD",
  au: "AUD",
  in: "INR",
  de: "EUR",
  fr: "EUR",
  nl: "EUR",
  it: "EUR",
  es: "EUR",
};

/** Pure map: Adzuna result -> unified shape. Has salary range + location. */
export function mapAdzuna(raw: AdzunaJob, country: string): NormalizedJob {
  const location = raw.location?.display_name || null;
  const haystack = `${raw.title} ${location ?? ""} ${raw.description ?? ""}`;
  return {
    source: "adzuna",
    sourceId: String(raw.id),
    title: raw.title,
    company: raw.company?.display_name || "Unknown",
    location,
    remote: /\bremote\b/i.test(haystack),
    tags: [],
    category: raw.category?.label || null,
    employmentType: raw.contract_time || null,
    salaryMin: raw.salary_min ?? null,
    salaryMax: raw.salary_max ?? null,
    salaryCurrency:
      raw.salary_min != null || raw.salary_max != null
        ? CURRENCY_BY_COUNTRY[country] ?? null
        : null,
    salaryRaw: null,
    url: raw.redirect_url,
    description: raw.description || null,
    postedAt: toIso(raw.created),
  };
}

const country = (process.env.ADZUNA_COUNTRY ?? "us").toLowerCase();

const RESULTS_PER_PAGE = 50;
/** Pages fetched per role — 3 roles × 2 pages = ≤6 calls per refresh, well
 *  inside Adzuna's free-tier quota (~250 calls/day). */
const PAGES_PER_ROLE = 2;

/** Pure URL builder for one role-targeted search page (unit-testable). */
export function adzunaSearchUrl(opts: {
  id: string;
  key: string;
  country: string;
  what: string;
  where: string | null;
  page: number;
}): string {
  return (
    `https://api.adzuna.com/v1/api/jobs/${opts.country}/search/${opts.page}` +
    `?app_id=${encodeURIComponent(opts.id)}&app_key=${encodeURIComponent(opts.key)}` +
    `&what=${encodeURIComponent(opts.what)}` +
    (opts.where ? `&where=${encodeURIComponent(opts.where)}` : "") +
    `&results_per_page=${RESULTS_PER_PAGE}&content-type=application/json`
  );
}

/**
 * Adzuna aggregator. Activates only when both keys are present; otherwise
 * `enabled()` is false and the refresh service records it as "skipped".
 *
 * Role-aware: one search per TARGET_ROLE (`what=`), optionally pinned to
 * ADZUNA_WHERE (e.g. "India"), up to PAGES_PER_ROLE pages each. Without a
 * `what=` term Adzuna just returns the newest 50 postings of any kind —
 * useless for role targeting. Role queries overlap ("Business Analyst" and
 * "Data Analyst" both surface "Business Data Analyst") → de-dupe by sourceId.
 */
export const adzuna: Connector = {
  name: "adzuna",
  label: "Adzuna",
  enabled: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  async fetch() {
    const id = process.env.ADZUNA_APP_ID!;
    const key = process.env.ADZUNA_APP_KEY!;
    const where = process.env.ADZUNA_WHERE?.trim() || null;

    const seen = new Set<string>();
    const unique: NormalizedJob[] = [];
    for (const role of TARGET_ROLES) {
      for (let page = 1; page <= PAGES_PER_ROLE; page++) {
        const data = await fetchJson<AdzunaResponse>(
          adzunaSearchUrl({ id, key, country, what: role, where, page })
        );
        const results = data.results ?? [];
        for (const r of results) {
          const k = String(r.id);
          if (seen.has(k)) continue;
          seen.add(k);
          unique.push(mapAdzuna(r, country));
        }
        if (results.length < RESULTS_PER_PAGE) break; // last page for this role
      }
    }
    return unique;
  },
};
