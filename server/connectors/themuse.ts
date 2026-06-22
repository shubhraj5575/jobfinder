import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://www.themuse.com/api/public/jobs";

export interface TheMuseJob {
  id: number;
  name: string;
  publication_date?: string;
  company: { id?: number; name: string; short_name?: string };
  locations: { name: string }[];
  categories: { name: string }[];
  levels: { name: string; short_name?: string }[];
  contents?: string;
  refs: { landing_page: string };
}

interface TheMuseResponse {
  page: number;
  page_count: number;
  results: TheMuseJob[];
}

/** Pure map: The Muse job -> unified shape. */
export function mapThemuse(raw: TheMuseJob): NormalizedJob {
  const locationNames = raw.locations.map((l) => l.name);
  const remote = locationNames.some((n) => /remote|flexible/i.test(n));
  const location = locationNames.length > 0 ? locationNames.join(", ") : null;
  const category = raw.categories.length > 0 ? raw.categories[0].name : null;
  const tags = raw.levels.map((l) => l.name);
  const description = raw.contents?.trim() ? raw.contents.trim() : null;

  return {
    source: "themuse",
    sourceId: String(raw.id),
    title: raw.name,
    company: raw.company.name,
    location,
    remote,
    tags,
    category,
    // The Muse's `type` is the listing kind (external/native), not an employment
    // type (full/part-time), so it would only pollute the employmentType facet.
    employmentType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: raw.refs.landing_page,
    description,
    postedAt: toIso(raw.publication_date),
  };
}

const PAGES_TO_FETCH = 3;

export const themuse: Connector = {
  name: "themuse",
  label: "The Muse",
  enabled: () => true,
  async fetch() {
    const jobs: NormalizedJob[] = [];

    for (let page = 0; page < PAGES_TO_FETCH; page++) {
      try {
        const url = `${ENDPOINT}?page=${page}`;
        const data = await fetchJson<TheMuseResponse>(url);
        const results = data.results ?? [];
        if (results.length === 0) break;
        jobs.push(...results.map(mapThemuse));
        if (page >= (data.page_count ?? 0) - 1) break;
      } catch {
        // A failed later page shouldn't abort earlier results
        break;
      }
    }

    return jobs;
  },
};
