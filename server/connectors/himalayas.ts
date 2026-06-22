import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://himalayas.app/jobs/api?limit=50";

export interface HimalayasJob {
  title: string;
  excerpt: string;
  companyName: string;
  companySlug: string;
  companyLogo: string;
  employmentType: string | null;
  minSalary: number | null;
  maxSalary: number | null;
  salaryPeriod: string | null;
  seniority: string[];
  currency: string | null;
  locationRestrictions: string[];
  timezoneRestrictions: number[];
  categories: string[];
  parentCategories: string[];
  description: string | null;
  pubDate: number;
  expiryDate: number | null;
  applicationLink: string;
  guid: string;
}

interface HimalayasResponse {
  jobs: HimalayasJob[];
}

/** Pure map: Himalayas job -> unified shape. Himalayas is remote-only. */
export function mapHimalayas(raw: HimalayasJob): NormalizedJob {
  const location =
    raw.locationRestrictions && raw.locationRestrictions.length > 0
      ? raw.locationRestrictions.join(", ")
      : null;

  // salary: treat 0 or missing as null
  const salaryMin = raw.minSalary && raw.minSalary > 0 ? raw.minSalary : null;
  const salaryMax = raw.maxSalary && raw.maxSalary > 0 ? raw.maxSalary : null;
  const salaryCurrency =
    salaryMin !== null || salaryMax !== null ? raw.currency ?? null : null;

  // description: prefer HTML description, fall back to excerpt, then null
  const desc =
    (raw.description && raw.description.trim()) ||
    (raw.excerpt && raw.excerpt.trim()) ||
    null;

  // sourceId: derive from applicationLink (last path segment) or full URL
  const sourceId = raw.applicationLink || raw.guid;

  // pubDate is 10-digit UNIX seconds — pass directly to toIso()
  return {
    source: "himalayas",
    sourceId,
    title: raw.title,
    company: raw.companyName,
    location,
    remote: true,
    tags: raw.categories ?? [],
    category: raw.categories && raw.categories.length > 0 ? raw.categories[0] : null,
    employmentType: raw.employmentType || null,
    salaryMin,
    salaryMax,
    salaryCurrency,
    salaryRaw: null,
    url: raw.applicationLink || raw.guid,
    description: desc,
    postedAt: toIso(raw.pubDate),
  };
}

export const himalayas: Connector = {
  name: "himalayas",
  label: "Himalayas",
  enabled: () => true,
  async fetch() {
    const data = await fetchJson<HimalayasResponse>(ENDPOINT);
    return (data.jobs ?? []).map(mapHimalayas);
  },
};
