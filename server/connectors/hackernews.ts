import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

const ALGOLIA_SEARCH =
  "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&query=hiring&hitsPerPage=20";
const ALGOLIA_ITEMS = "https://hn.algolia.com/api/v1/items/";

// ---------------------------------------------------------------------------
// Algolia API shapes
// ---------------------------------------------------------------------------

interface AlgoliaHit {
  objectID: string;
  title: string;
}

interface AlgoliaSearchResult {
  hits: AlgoliaHit[];
}

export interface HnComment {
  id: number;
  author: string | null;
  text: string | null;
  created_at: string;
  created_at_i: number;
  children?: HnComment[];
}

interface HnThread {
  id: number;
  title: string;
  children: HnComment[];
}

// ---------------------------------------------------------------------------
// HTML utilities
// ---------------------------------------------------------------------------

/** Decode common HTML entities to plain text. */
function decodeEntities(html: string): string {
  return html
    .replace(/&#x2F;/gi, "/")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x2f;/gi, "/"); // lowercase variant
}

/** Strip all HTML tags, returning plain text. */
function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

/**
 * Extract the "header" line from a HN comment: everything before the first
 * <p> tag.  HN uses <p> as paragraph separator — there are NO newlines in
 * the raw HTML.
 */
function extractHeader(html: string): string {
  const beforeParagraph = html.split(/<p>/i)[0];
  // Strip any inline tags (<i>, <b>, <a …>, etc.) that wrap the header
  return stripTags(beforeParagraph).trim();
}

/**
 * Extract the first https?:// URL from the comment HTML.
 * Must decode entities FIRST because HN encodes href slashes as &#x2F;
 */
function extractFirstUrl(html: string): string | null {
  const decoded = decodeEntities(html);
  // Match href="..." first (more reliable than matching bare text)
  const hrefMatch = decoded.match(/href="(https?:\/\/[^"]+)"/i);
  if (hrefMatch) return hrefMatch[1];
  // Fallback: bare URL in text
  const bareMatch = decoded.match(/https?:\/\/[^\s<>"]+/i);
  return bareMatch ? bareMatch[0] : null;
}

// ---------------------------------------------------------------------------
// Pure parser — exported for unit testing
// ---------------------------------------------------------------------------

/**
 * Parse a top-level HN "Who is hiring?" comment into a NormalizedJob.
 * Returns null for deleted/empty comments or non-parseable postings.
 *
 * Convention: first line is pipe-separated fields, e.g.:
 *   Company | Role | Location | REMOTE | …
 *
 * We REQUIRE a "|" in the HEADER (before the first <p>) — anything without
 * one is prose and gets skipped.
 */
export function parseHnComment(comment: HnComment): NormalizedJob | null {
  const html = comment.text;

  // Skip deleted or empty
  if (!html || html.trim() === "") return null;

  const header = extractHeader(html);

  // REQUIRE at least one pipe in the header
  if (!header.includes("|")) return null;

  // Decode entities in the header for clean field extraction
  const decodedHeader = decodeEntities(header);
  const parts = decodedHeader.split("|").map((s) => s.trim());

  const company = parts[0];
  if (!company) return null;

  const title = parts[1] ?? "See posting";

  // Remote: case-insensitive search across the full plain text
  const plainFull = decodeEntities(stripTags(html));
  const remote = /\bremote\b/i.test(plainFull);

  // Location: look for a segment that resembles a place name.
  // Heuristic: a segment containing a comma or known geo indicators
  // (city, country patterns) but NOT purely employment-type words.
  // We intentionally return null rather than guess wrong.
  const locationSegments = parts.slice(2);
  const locationRe = /\b([A-Z][a-z]+,?\s+[A-Z]{2}\b|[A-Z][a-z]+,?\s+[A-Z][a-z]+|[A-Z]{2}\b.*?[A-Z][a-z])/;
  const locationKeywords =
    /\b(onsite|on-site|hybrid|full.?time|part.?time|contract|permanent|remote|hiring)\b/i;

  let location: string | null = null;
  for (const seg of locationSegments) {
    const decoded = decodeEntities(seg.trim());
    // Skip segments that are clearly employment-type or remote flags
    if (locationKeywords.test(decoded) && !decoded.includes(",")) continue;
    // Reject salary-like segments: digits, currency symbols ($£€), or
    // percentage signs are a strong signal it's not a place name
    if (/[\d$£€%]/.test(decoded)) continue;
    // Accept segments with a comma (City, Country / City, State) or
    // mixed-case multi-word that looks like a place
    if (decoded.includes(",") || locationRe.test(decoded)) {
      location = decoded;
      break;
    }
  }

  // URL: first href in HTML, decoded; fallback to HN permalink
  const url =
    extractFirstUrl(html) ??
    `https://news.ycombinator.com/item?id=${comment.id}`;

  return {
    source: "hackernews",
    sourceId: String(comment.id),
    title,
    company,
    location,
    remote,
    tags: [],
    category: null,
    employmentType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: null,
    url,
    description: html, // raw HTML as-is
    postedAt: toIso(comment.created_at_i),
  };
}

// ---------------------------------------------------------------------------
// Connector
// ---------------------------------------------------------------------------

/** Find the most recent "Who is hiring?" thread (not freelancer / wants-to-be-hired). */
async function findCurrentThread(): Promise<string | null> {
  const data = await fetchJson<AlgoliaSearchResult>(ALGOLIA_SEARCH);
  const hit = (data.hits ?? []).find(
    (h) => /who is hiring/i.test(h.title) && !/freelancer|wants to be hired/i.test(h.title)
  );
  return hit ? hit.objectID : null;
}

export const hackernews: Connector = {
  name: "hackernews",
  label: "HN Who's Hiring",
  enabled: () => true,
  async fetch(): Promise<NormalizedJob[]> {
    let objectID: string | null;
    try {
      objectID = await findCurrentThread();
    } catch {
      return [];
    }
    if (!objectID) return [];

    let thread: HnThread;
    try {
      thread = await fetchJson<HnThread>(`${ALGOLIA_ITEMS}${objectID}`);
    } catch {
      return [];
    }

    const children = thread.children ?? [];
    const jobs: NormalizedJob[] = [];
    for (const comment of children) {
      const job = parseHnComment(comment);
      if (job) jobs.push(job);
    }
    return jobs;
  },
};
