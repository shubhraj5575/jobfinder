import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { fetchJson } from "./http.ts";

export interface AdzunaJob {
  id: string | number;
  title: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  created?: string;
  redirect_url: string;
  description?: string;
  salary_min?: number;
  salary_max?: number;
  category?: { label?: string };
  contract_time?: string;
}

interface AdzunaResponse {
  results: AdzunaJob[];
}

const CURRENCY_BY_COUNTRY: Record<string, string> = {
  gb: "GBP",
  us: "USD",
  ca: "CAD",
  au: "AUD",
  in: "INR",
  de: "EUR",
  fr: "EUR",
  nl: "EUR",
  it: "EUR",
  es: "EUR",
};

/** Pure map: Adzuna result -> unified shape. Has salary range + location. */
export function mapAdzuna(raw: AdzunaJob, country: string): NormalizedJob {
  const location = raw.location?.display_name || null;
  const haystack = `${raw.title} ${location ?? ""} ${raw.description ?? ""}`;
  return {
    source: "adzuna",
    sourceId: String(raw.id),
    title: raw.title,
    company: raw.company?.display_name || "Unknown",
    location,
    remote: /\bremote\b/i.test(haystack),
    tags: [],
    category: raw.category?.label || null,
    employmentType: raw.contract_time || null,
    salaryMin: raw.salary_min ?? null,
    salaryMax: raw.salary_max ?? null,
    salaryCurrency:
      raw.salary_min != null || raw.salary_max != null
        ? CURRENCY_BY_COUNTRY[country] ?? null
        : null,
    salaryRaw: null,
    url: raw.redirect_url,
    description: raw.description || null,
    postedAt: toIso(raw.created),
  };
}

const country = (process.env.ADZUNA_COUNTRY ?? "us").toLowerCase();

/**
 * Adzuna aggregator. Activates only when both keys are present; otherwise
 * `enabled()` is false and the refresh service records it as "skipped".
 */
export const adzuna: Connector = {
  name: "adzuna",
  label: "Adzuna",
  enabled: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  async fetch() {
    const id = process.env.ADZUNA_APP_ID!;
    const key = process.env.ADZUNA_APP_KEY!;
    const url =
      `https://api.adzuna.com/v1/api/jobs/${country}/search/1` +
      `?app_id=${encodeURIComponent(id)}&app_key=${encodeURIComponent(key)}` +
      `&results_per_page=50&content-type=application/json`;
    const data = await fetchJson<AdzunaResponse>(url);
    return (data.results ?? []).map((r) => mapAdzuna(r, country));
  },
};
