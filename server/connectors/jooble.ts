import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import { TARGET_ROLES } from "./jobspy.config.ts";

export interface JoobleJob {
  id?: string | number;
  title?: string;
  company?: string;
  location?: string;
  snippet?: string;
  salary?: string;
  type?: string;
  link?: string;
  updated?: string;
}

interface JoobleResponse {
  jobs?: JoobleJob[];
}

export function mapJooble(raw: JoobleJob): NormalizedJob {
  const title = raw.title || "Untitled";
  const company = raw.company || "Unknown";
  const url = raw.link || `https://jooble.org/job/${encodeURIComponent(String(raw.id ?? title))}`;
  const haystack = `${title} ${raw.location ?? ""} ${raw.snippet ?? ""}`;
  return {
    source: "jooble",
    sourceId: String(raw.id ?? url),
    title,
    company,
    location: raw.location || null,
    remote: /\bremote\b/i.test(haystack),
    tags: [],
    category: null,
    employmentType: raw.type || null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryRaw: raw.salary || null,
    url,
    description: raw.snippet || null,
    postedAt: toIso(raw.updated),
  };
}

export function joobleBody(role: string, location: string | null): Record<string, string> {
  return {
    keywords: role,
    location: location ?? "",
  };
}

async function fetchJooble(apiKey: string, body: Record<string, string>): Promise<JoobleResponse> {
  const res = await fetch(`https://jooble.org/api/${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} for Jooble`);
  return (await res.json()) as JoobleResponse;
}

export const jooble: Connector = {
  name: "jooble",
  label: "Jooble",
  enabled: () => Boolean(process.env.JOOBLE_API_KEY),
  async fetch() {
    const key = process.env.JOOBLE_API_KEY!;
    const seen = new Set<string>();
    const out: NormalizedJob[] = [];
    for (const role of TARGET_ROLES) {
      for (const body of [joobleBody(role, "India"), joobleBody(`${role} remote`, null)]) {
        const data = await fetchJooble(key, body);
        for (const raw of data.jobs ?? []) {
          const mapped = mapJooble(raw);
          const dedupe = `${mapped.sourceId}|${mapped.url}`;
          if (seen.has(dedupe)) continue;
          seen.add(dedupe);
          out.push(mapped);
        }
      }
    }
    return out;
  },
};
