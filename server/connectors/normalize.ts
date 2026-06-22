/**
 * Lowercase, strip diacritics, and reduce any run of non-alphanumeric
 * characters to a single space. Used to make company/title comparable across
 * trivial formatting differences. Empty/nullish -> "".
 */
export function normalizeText(s: string | null | undefined): string {
  if (!s) return "";
  return s
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "") // strip combining diacritical marks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Hostname of a URL, lowercased, without a leading "www.". "" if unparseable. */
export function extractHost(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Stable dedup key for a job: normalized company + title + the source URL host.
 * Including the host makes the key per-source by design.
 */
export function buildDedupKey(input: {
  company: string;
  title: string;
  url: string;
}): string {
  return [
    normalizeText(input.company),
    normalizeText(input.title),
    extractHost(input.url),
  ].join("|");
}

/**
 * Cross-source collapse key: normalized company + title, with NO url host. The
 * same posting on two sources yields the same merge key (unlike `buildDedupKey`,
 * which is per-source by design). Used to group equivalent listings at read time.
 */
export function buildMergeKey(input: { company: string; title: string }): string {
  return [normalizeText(input.company), normalizeText(input.title)].join("|");
}
