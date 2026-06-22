/**
 * The unified job shape every connector emits. The refresh service adds
 * `fetchedAt` and the computed `dedupKey` before upserting into the DB.
 */
export interface NormalizedJob {
  source: string;
  sourceId: string;
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  tags: string[];
  category: string | null;
  employmentType: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  /** Raw salary string when a source gives free-text salary; never parsed. */
  salaryRaw: string | null;
  url: string;
  description: string | null;
  /** ISO-8601 UTC string, or null when the source omits a date. */
  postedAt: string | null;
}

export interface Connector {
  /** Stable source key, also stored on each job (e.g. "remotive"). */
  name: string;
  /** Human label for UI/logs. */
  label: string;
  /** False when the connector lacks required config (e.g. Adzuna keys). */
  enabled(): boolean;
  /** Fetch + normalize. May throw on network/parse errors. */
  fetch(): Promise<NormalizedJob[]>;
}

/**
 * Coerce a source date into an ISO-8601 UTC string.
 * - number  -> unix seconds (Arbeitnow's `created_at`)
 * - string  -> ISO; if it carries no timezone, it's treated as UTC
 *              (Remotive's `publication_date` is a bare "2026-06-19T19:46:09")
 * Returns null for missing/unparseable input.
 */
export function toIso(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  let date: Date;
  if (typeof value === "number") {
    date = new Date(value * 1000);
  } else {
    const hasTz = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value.trim());
    date = new Date(hasTz ? value : value + "Z");
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
