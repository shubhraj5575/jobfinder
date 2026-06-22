import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://www.arbeitnow.com/api/job-board-api";

export interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description?: string;
  remote?: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number; // unix SECONDS
}

interface ArbeitnowResponse {
  data: ArbeitnowJob[];
}

/** Pure map: Arbeitnow job -> unified shape. Mixed remote/onsite; no salary. */
export function mapArbeitnow(raw: ArbeitnowJob): NormalizedJob {
  return {
    source: "arbeitnow",
    sourceId: raw.slug,
    title: raw.title,
    company: raw.company_name,
    location: raw.location || null,
    remote: Boolean(raw.remote),
    tags: raw.tags ?? [],
    category: null,
    employmentType: raw.job_types?.[0] ?? null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: raw.url,
    description: raw.description || null,
    postedAt: toIso(raw.created_at),
  };
}

export const arbeitnow: Connector = {
  name: "arbeitnow",
  label: "Arbeitnow",
  enabled: () => true,
  async fetch() {
    const data = await fetchJson<ArbeitnowResponse>(ENDPOINT);
    return (data.data ?? []).map(mapArbeitnow);
  },
};
