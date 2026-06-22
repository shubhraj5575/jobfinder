import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://jobicy.com/api/v2/remote-jobs?count=50";

export interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobGeo?: string;
  jobLevel?: string;
  jobType?: string[] | string;
  jobIndustry?: string[];
  jobExcerpt?: string;
  jobDescription?: string;
  pubDate?: string;
  /** Actual field names from live API (not annualSalaryMin/Max) */
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
}

interface JobicyResponse {
  jobs: JobicyJob[];
}

/** Pure map: Jobicy job -> unified shape. Jobicy is remote-only. */
export function mapJobicy(raw: JobicyJob): NormalizedJob {
  const industry = raw.jobIndustry ?? [];
  const jobTypeArr = Array.isArray(raw.jobType)
    ? raw.jobType
    : raw.jobType
    ? [raw.jobType]
    : [];

  const salaryMin =
    raw.salaryMin && raw.salaryMin !== 0 ? raw.salaryMin : null;
  const salaryMax =
    raw.salaryMax && raw.salaryMax !== 0 ? raw.salaryMax : null;
  const salaryCurrency =
    salaryMin !== null || salaryMax !== null ? (raw.salaryCurrency ?? null) : null;

  const description = raw.jobDescription?.trim()
    ? raw.jobDescription
    : raw.jobExcerpt?.trim()
    ? raw.jobExcerpt
    : null;

  return {
    source: "jobicy",
    sourceId: String(raw.id),
    title: raw.jobTitle,
    company: raw.companyName,
    location: raw.jobGeo || null,
    remote: true,
    tags: industry,
    category: industry[0] ?? null,
    employmentType: jobTypeArr[0] ?? null,
    salaryMin,
    salaryMax,
    salaryCurrency,
    salaryRaw: null,
    url: raw.url,
    description,
    postedAt: toIso(raw.pubDate),
  };
}

export const jobicy: Connector = {
  name: "jobicy",
  label: "Jobicy",
  enabled: () => true,
  async fetch() {
    const data = await fetchJson<JobicyResponse>(ENDPOINT);
    return (data.jobs ?? []).map(mapJobicy);
  },
};
