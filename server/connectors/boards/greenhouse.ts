import type { NormalizedJob } from "../types.ts";
import { toIso } from "../types.ts";
import { fetchJson } from "../http.ts";

const ENDPOINT = "https://boards-api.greenhouse.io/v1/boards";

export interface GreenhouseJob {
  id: number;
  title: string;
  company_name?: string;
  absolute_url: string;
  location: { name: string } | null;
  updated_at: string;
  first_published?: string;
  /** HTML that is HTML-entity-encoded (e.g. &lt;p&gt;). */
  content?: string;
  internal_job_id?: number;
  requisition_id?: string;
  metadata?: unknown;
}

interface GreenhouseResponse {
  jobs: GreenhouseJob[];
  meta?: unknown;
}

/**
 * Decode HTML entities so the stored description is real HTML.
 * The Greenhouse `content` field double-encodes HTML as named and numeric
 * entities (e.g. &lt;p&gt;, &#39;, &#xE9;).
 * Decode order: named + numeric first, &amp; last (prevents double-decode).
 */
function decodeEntities(html: string): string {
  // Named entities (excluding &amp; – handled last)
  let out = html
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  // Decimal numeric entities: &#NNN;
  out = out.replace(/&#(\d+);/g, (_match, dec) =>
    String.fromCodePoint(Number(dec))
  );

  // Hex numeric entities: &#xNNN; or &#XNNN;
  out = out.replace(/&#x([0-9a-fA-F]+);/gi, (_match, hex) =>
    String.fromCodePoint(parseInt(hex, 16))
  );

  // &amp; last — avoids double-decode of &amp;lt; → &lt; → <
  out = out.replace(/&amp;/g, "&");

  return out;
}

/**
 * Pure mapper: Greenhouse raw job → unified NormalizedJob shape.
 * @param raw     Raw job object from the Greenhouse boards API.
 * @param label   Human label for the board (used as company fallback).
 * @param slug    Board slug (used as company fallback when label is also absent).
 */
export function mapGreenhouseJob(
  raw: GreenhouseJob,
  label?: string,
  slug?: string
): NormalizedJob {
  const company = raw.company_name?.trim() || label || slug || "";

  const locationName = raw.location?.name ?? null;
  const remote = locationName ? /remote/i.test(locationName) : false;

  const rawContent = raw.content?.trim();
  const description = rawContent ? decodeEntities(rawContent) : null;

  return {
    source: "greenhouse",
    sourceId: String(raw.id),
    title: raw.title,
    company,
    location: locationName,
    remote,
    tags: [],
    category: null,
    employmentType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url: raw.absolute_url,
    description,
    postedAt: toIso(raw.updated_at),
  };
}

/**
 * Fetch all jobs from a Greenhouse job board.
 * Throws a clear error on non-2xx (e.g. 404 for an invalid slug).
 * @param slug   Greenhouse board slug (e.g. "stripe").
 * @param label  Optional human label; falls back to slug for `company`.
 */
export async function fetchGreenhouse(
  slug: string,
  label?: string
): Promise<NormalizedJob[]> {
  const url = `${ENDPOINT}/${encodeURIComponent(slug)}/jobs?content=true`;
  const data = await fetchJson<GreenhouseResponse>(url);
  return (data.jobs ?? []).map((raw) => mapGreenhouseJob(raw, label, slug));
}
