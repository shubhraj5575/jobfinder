/**
 * Net-new role/geo configuration for the JobSpy multi-board scraper.
 *
 * Edit `TARGET_ROLES` to change what gets searched. Everything else is tuned
 * from env vars (see `.env.example`). Board on/off defaults follow the project
 * plan: indeed/naukri/google ON (India + remote), linkedin/glassdoor/
 * zip_recruiter OFF (they 429 unproxied — opt in via env).
 *
 * Step-0 smoke note (2026-06-22): unproxied from a plain residential IP only
 * Indeed returned results; Naukri answered `406 recaptcha required` and Google
 * returned 0 rows. The dormant boards stay wired so a proxy (`JOBSPY_PROXIES`)
 * or a different IP activates them without code changes; until then they log a
 * per-board `[jobspy:<board>]` error and contribute nothing.
 */

/**
 * The role family this whole app hunts for — deliberately NARROW (2026-07-02):
 * every extra role costs scrape passes and LLM scoring quota. Searching
 * "Data Analyst" also surfaces "Business Data Analyst"; LIKE-matching in the
 * pipeline catches "Junior …" variants. The profile's targetRoles (Profile
 * tab) overrides this for pipeline selection; this list drives the scraper.
 */
export const TARGET_ROLES: string[] = [
  "Business Analyst",
  "Data Analyst",
  "Product Analyst",
  // v7: two extra scrape queries only — the wider synonym net lives in
  // pipeline.ts ROLE_SYNONYMS (free at selection time); every role added HERE
  // costs scrape passes per board plus Adzuna API calls.
  "Associate Product Manager",
  "Operations Analyst",
];

/** One scrape pass for a board: a geo/remote slice of the search. */
export interface BoardVariant {
  /** JobSpy `location` string (e.g. "India"); null lets the board decide. */
  location: string | null;
  /** JobSpy `country_indeed` (used by Indeed/Glassdoor). */
  countryIndeed: string;
  /** JobSpy `is_remote` toggle for this slice. */
  isRemote: boolean;
  /**
   * Google-only query template; `{term}` is replaced with each target role.
   * Google ignores `search_term` and needs a natural-language query.
   */
  googleSearchTerm?: string;
}

/** A single board (== one connector / one `source`) and its scrape slices. */
export interface BoardConfig {
  /** JobSpy site_name and our `source` key (e.g. "indeed"). */
  site: string;
  /** Human label for UI/logs. */
  label: string;
  /** Default on/off; ANDed with the JobSpy-installed probe in `enabled()`. */
  enabled: boolean;
  variants: BoardVariant[];
}

/** Runtime knobs shared by every board, sourced from env. */
export interface JobSpyRuntimeConfig {
  targetRoles: string[];
  resultsWanted: number;
  hoursOld: number | null;
  timeoutMs: number;
  proxies: string[] | null;
}

function intEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

function boolEnv(name: string): boolean {
  return /^(1|true|yes|on)$/i.test(process.env[name] ?? "");
}

/** Built once from env at import time; pure config, no side effects. */
export const runtimeConfig: JobSpyRuntimeConfig = {
  targetRoles: TARGET_ROLES,
  resultsWanted: intEnv("JOBSPY_RESULTS_WANTED", 25),
  hoursOld: process.env.JOBSPY_HOURS_OLD
    ? intEnv("JOBSPY_HOURS_OLD", 0) || null
    : null,
  timeoutMs: intEnv("JOBSPY_TIMEOUT_MS", 120000),
  proxies: process.env.JOBSPY_PROXIES
    ? process.env.JOBSPY_PROXIES.split(",").map((p) => p.trim()).filter(Boolean)
    : null,
};

const INDIA_VARIANT: BoardVariant = {
  location: "India",
  countryIndeed: "India",
  isRemote: false,
};

const REMOTE_VARIANT: BoardVariant = {
  location: "Remote",
  countryIndeed: "India",
  isRemote: true,
};

/**
 * The board map. linkedin/glassdoor/zip_recruiter are opt-in via env because
 * they rate-limit (429) hard without a proxy.
 */
export const boards: BoardConfig[] = [
  {
    site: "indeed",
    label: "Indeed",
    enabled: true,
    variants: [INDIA_VARIANT, REMOTE_VARIANT],
  },
  {
    site: "naukri",
    label: "Naukri",
    enabled: true,
    variants: [INDIA_VARIANT],
  },
  {
    site: "google",
    label: "Google Jobs",
    enabled: true,
    variants: [
      { ...INDIA_VARIANT, googleSearchTerm: "{term} jobs in India" },
      { ...REMOTE_VARIANT, googleSearchTerm: "remote {term} jobs" },
    ],
  },
  {
    site: "linkedin",
    label: "LinkedIn",
    enabled: boolEnv("JOBSPY_LINKEDIN_ENABLED"),
    variants: [INDIA_VARIANT, REMOTE_VARIANT],
  },
  {
    site: "glassdoor",
    label: "Glassdoor",
    enabled: boolEnv("JOBSPY_GLASSDOOR_ENABLED"),
    variants: [INDIA_VARIANT],
  },
  {
    site: "zip_recruiter",
    label: "ZipRecruiter",
    enabled: boolEnv("JOBSPY_ZIPRECRUITER_ENABLED"),
    variants: [REMOTE_VARIANT],
  },
];
