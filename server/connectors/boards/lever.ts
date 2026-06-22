import type { NormalizedJob } from "../types.ts";
import { toIso } from "../types.ts";
import { fetchJson } from "../http.ts";

const API_BASE = "https://api.lever.co/v0/postings";

export interface LeverJob {
  id: string;
  text: string;
  categories: {
    commitment: string | null;
    department: string | null;
    location: string | null;
    team: string | null;
    allLocations: string[];
  };
  /** Unix MILLISECONDS (13 digits). Use Math.floor(createdAt / 1000) before passing to toIso(). */
  createdAt: number;
  description: string | null;
  descriptionBody: string | null;
  descriptionPlain: string;
  descriptionBodyPlain: string;
  hostedUrl: string;
  applyUrl: string;
  workplaceType: string;
  country: string | null;
  additional: string;
  additionalPlain: string;
  lists: unknown[];
  opening: unknown;
}

/**
 * Pure mapper: Lever raw posting → unified NormalizedJob shape.
 * `company` is supplied by the caller (Lever postings carry no org-name field).
 */
export function mapLeverJob(raw: LeverJob, company: string): NormalizedJob {
  const location = raw.categories?.location || null;

  // remote = explicit workplaceType OR location string contains "remote"
  const remote =
    raw.workplaceType === "remote" || /remote/i.test(location ?? "");

  // description: HTML field first, fall back to descriptionBody; null if both empty
  const description =
    raw.description?.trim() ? raw.description :
    raw.descriptionBody?.trim() ? raw.descriptionBody :
    null;

  return {
    source: "lever",
    sourceId: raw.id,
    title: raw.text,
    company,
    location,
    remote,
    tags: [],
    category: raw.categories?.department || null,
    employmentType: raw.categories?.commitment || null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: raw.hostedUrl || raw.applyUrl,
    description,
    // createdAt is Unix MILLISECONDS; toIso() expects seconds for numbers
    postedAt: toIso(Math.floor(raw.createdAt / 1000)),
  };
}

/**
 * Fetch all open postings for a Lever board slug.
 * Throws a clear error on non-2xx responses (e.g. unknown slug → 404).
 * Returns [] (HTTP 200) when the board exists but has no open roles.
 *
 * @param slug  Lever board slug, e.g. "matchgroup"
 * @param label Human-readable company name; falls back to slug if omitted
 */
export async function fetchLever(slug: string, label?: string): Promise<NormalizedJob[]> {
  const url = `${API_BASE}/${encodeURIComponent(slug)}?mode=json`;
  const company = label ?? slug;
  const postings = await fetchJson<LeverJob[]>(url);
  return postings.map((raw) => mapLeverJob(raw, company));
}
