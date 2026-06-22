import type { NormalizedJob } from "../types.ts";
import { toIso } from "../types.ts";
import { fetchJson } from "../http.ts";

const BASE_URL = "https://api.ashbyhq.com/posting-api/job-board";

export interface AshbyJob {
  id: string;
  title: string;
  department: string | null;
  team: string | null;
  employmentType: string | null;
  location: string;
  secondaryLocations: unknown[];
  publishedAt?: string;
  isListed: boolean;
  isRemote: boolean | null;
  workplaceType: string | null;
  address?: {
    postalAddress?: Record<string, string>;
  };
  jobUrl?: string;
  applyUrl?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
}

interface AshbyResponse {
  jobs: AshbyJob[];
  apiVersion?: string;
}

/** Pure map: Ashby job -> unified shape. No I/O. */
export function mapAshbyJob(raw: AshbyJob, company: string): NormalizedJob {
  const loc = raw.location || null;
  const remote =
    raw.isRemote === true ||
    raw.workplaceType === "Remote" ||
    /remote/i.test(raw.location ?? "");

  return {
    source: "ashby",
    sourceId: raw.id,
    title: raw.title,
    company,
    location: loc,
    remote,
    tags: [],
    category: raw.department || null,
    employmentType: raw.employmentType || null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: raw.jobUrl ?? raw.applyUrl ?? "",
    description: raw.descriptionHtml ?? null,
    postedAt: toIso(raw.publishedAt),
  };
}

/**
 * Fetch all listed jobs from an Ashby-hosted job board.
 * Throws a clear error on non-2xx (e.g. bad slug).
 */
export async function fetchAshby(
  slug: string,
  label?: string
): Promise<NormalizedJob[]> {
  const company = label ?? slug;
  const url = `${BASE_URL}/${slug}`;
  const data = await fetchJson<AshbyResponse>(url);
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => mapAshbyJob(j, company));
}
