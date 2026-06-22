import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://remotive.com/api/remote-jobs";

export interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

interface RemotiveResponse {
  jobs: RemotiveJob[];
}

/** Pure map: Remotive job -> unified shape. Remotive is all-remote. */
export function mapRemotive(raw: RemotiveJob): NormalizedJob {
  const salary = raw.salary?.trim() ? raw.salary.trim() : null;
  return {
    source: "remotive",
    sourceId: String(raw.id),
    title: raw.title,
    company: raw.company_name,
    location: raw.candidate_required_location || null,
    remote: true,
    tags: raw.tags ?? [],
    category: raw.category || null,
    employmentType: raw.job_type || null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: salary,
    url: raw.url,
    description: raw.description || null,
    postedAt: toIso(raw.publication_date),
  };
}

export const remotive: Connector = {
  name: "remotive",
  label: "Remotive",
  enabled: () => true,
  async fetch() {
    const data = await fetchJson<RemotiveResponse>(ENDPOINT);
    return (data.jobs ?? []).map(mapRemotive);
  },
};
