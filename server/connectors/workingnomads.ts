import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://www.workingnomads.com/api/exposed_jobs/";

export interface WorkingNomadsJob {
  url: string;
  title: string;
  description?: string;
  company_name: string;
  category_name?: string;
  tags?: string;
  location?: string;
  pub_date?: string;
}

/** Derive sourceId from the last non-empty path segment of the URL. */
function sourceIdFromUrl(url: string): string {
  const parts = url.replace(/\/$/, "").split("/");
  return parts[parts.length - 1] || url;
}

/** Pure map: Working Nomads job -> unified shape. All WN jobs are remote. */
export function mapWorkingnomads(raw: WorkingNomadsJob): NormalizedJob {
  const tagsRaw = raw.tags?.trim() ?? "";
  const tags = tagsRaw
    ? tagsRaw.split(",").map((t) => t.trim()).filter(Boolean)
    : [];

  return {
    source: "workingnomads",
    sourceId: sourceIdFromUrl(raw.url),
    title: raw.title,
    company: raw.company_name,
    location: raw.location?.trim() || null,
    remote: true,
    tags,
    category: raw.category_name || null,
    employmentType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: raw.url,
    description: raw.description?.trim() || null,
    postedAt: toIso(raw.pub_date),
  };
}

export const workingnomads: Connector = {
  name: "workingnomads",
  label: "Working Nomads",
  enabled: () => true,
  async fetch() {
    const data = await fetchJson<WorkingNomadsJob[]>(ENDPOINT);
    return (Array.isArray(data) ? data : []).map(mapWorkingnomads);
  },
};
