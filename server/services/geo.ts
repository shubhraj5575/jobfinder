/**
 * India geo matching for job locations, shared by the pipeline's candidate
 * selection (SQL) and any JS-side checks. Two kinds of signal:
 *
 * 1. City/region names — safe as plain substrings ("bengaluru" never appears
 *    inside an unrelated place name).
 * 2. The word "india" itself — NOT safe as a bare substring: `%india%` matches
 *    "Indianapolis, IN" and "Indiana, USA". It must be matched as an anchored
 *    word: start/end of string or a non-letter separator on BOTH sides
 *    ("India", "Bengaluru, India", "Remote - India", "(India) Remote").
 *    "indianapolis" has letters right after "india", so it never matches.
 *
 * The JS regex and the SQL fragment implement the exact same rule — tests pin
 * both against a shared accept/reject fixture so they can't drift apart.
 */

/** Major Indian tech-hub cities/regions, matched as plain lowercase substrings. */
export const INDIA_LOCATION_PATTERNS: string[] = [
  "bengaluru",
  "bangalore",
  "gurugram",
  "gurgaon",
  "noida",
  "new delhi",
  // Known bounded false positive: Delhi, NY / Delhi, CA. Word-anchoring would
  // NOT fix it (the comma is already a boundary) — kept deliberately since
  // Delhi is a top Indian market.
  "delhi",
  "mumbai",
  "pune",
  "hyderabad",
  "chennai",
  "kolkata",
  "ahmedabad",
  "jaipur",
  "indore",
  "kochi",
  "thiruvananthapuram",
  "chandigarh",
  "lucknow",
  // No "ncr": it substring-matches "Concrete, WA" / "Bancroft, IA" / "NCR
  // Corporation". The NCR region is already covered by noida/gurugram/gurgaon/
  // new delhi/delhi, so dropping it costs ~zero recall.
];

/** Anchored word "india": non-letter (or string edge) on both sides. */
const INDIA_WORD_RE = /(^|[^a-z])india([^a-z]|$)/;

/** True when a job's location string names India or an Indian city. */
export function isIndiaLocation(location: string | null): boolean {
  if (!location) return false;
  const loc = location.toLowerCase();
  if (INDIA_WORD_RE.test(loc)) return true;
  return INDIA_LOCATION_PATTERNS.some((p) => loc.includes(p));
}

/**
 * SQL mirror of `isIndiaLocation` as a parenthesized OR-clause over
 * `lower(<column>)`. The anchored-"india" rule uses SQLite GLOB character
 * classes (core SQLite, so libSQL local and Turso both support it) — the four
 * clauses are exactly the regex's exact/prefix/suffix/infix cases. NULL
 * locations never match (lower(NULL) is NULL → every comparison is falsy).
 * All patterns are module-constant [a-z ] strings — nothing user-supplied is
 * interpolated.
 */
export function indiaLocationSql(column: string): string {
  const col = `lower(${column})`;
  const clauses = [
    `${col} = 'india'`, // exact
    `${col} GLOB 'india[^a-z]*'`, // "india, remote" — at start, separator after
    `${col} GLOB '*[^a-z]india'`, // "bengaluru, india" — at end, separator before
    `${col} GLOB '*[^a-z]india[^a-z]*'`, // "remote - india (apac)" — infix
    ...INDIA_LOCATION_PATTERNS.map((p) => `${col} LIKE '%${p}%'`),
  ];
  return `(${clauses.join(" OR ")})`;
}
