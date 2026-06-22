/**
 * RemoteOK connector — https://remoteok.com/api
 *
 * Attribution required per RemoteOK ToS: link back to the job URL on
 * remoteok.com and mention "Remote OK" as the source on any page
 * displaying these listings (follow link, not nofollow).
 */

import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ENDPOINT = "https://remoteok.com/api";

// Raw shape of a single RemoteOK job (fields we use from the API)
export interface RemoteOKJob {
  slug: string;
  id: string;
  epoch: number;           // UNIX timestamp in seconds
  date: string;            // ISO-8601 with timezone, e.g. "2026-06-21T06:02:20+00:00"
  company: string;
  company_logo: string;
  position: string;        // job title
  tags: string[];
  description: string;     // may contain HTML
  location: string;        // empty string = no location info
  apply_url: string;
  salary_min: number;      // 0 = not provided
  salary_max: number;      // 0 = not provided
  logo: string;
  url: string;             // canonical listing URL for attribution
}

/** Pure map: RemoteOK job object → unified NormalizedJob shape. */
export function mapRemoteOK(raw: RemoteOKJob): NormalizedJob {
  const salaryMin = raw.salary_min && raw.salary_min > 0 ? raw.salary_min : null;
  const salaryMax = raw.salary_max && raw.salary_max > 0 ? raw.salary_max : null;
  const hasSalary = salaryMin !== null || salaryMax !== null;

  return {
    source: "remoteok",
    sourceId: String(raw.id),
    title: raw.position,
    company: raw.company,
    location: raw.location?.trim() || null,
    remote: true, // RemoteOK is exclusively remote jobs
    tags: raw.tags ?? [],
    category: null,
    employmentType: null,
    salaryMin,
    salaryMax,
    salaryCurrency: hasSalary ? "USD" : null, // RemoteOK salaries are USD
    salaryRaw: null,
    url: raw.url,
    description: raw.description?.trim() || null,
    postedAt: toIso(raw.date), // ISO string with tz → UTC ISO-8601
  };
}

export const remoteok: Connector = {
  name: "remoteok",
  label: "RemoteOK",
  enabled: () => true,
  async fetch() {
    // API returns array where index 0 is a legal/metadata notice — skip it
    const data = await fetchJson<RemoteOKJob[]>(ENDPOINT);
    return data.slice(1).map(mapRemoteOK);
  },
};
