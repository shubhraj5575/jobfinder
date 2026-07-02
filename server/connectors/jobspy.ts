import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Connector, NormalizedJob } from "./types.ts";
import { toIso } from "./types.ts";
import type { BoardConfig, JobSpyRuntimeConfig } from "./jobspy.config.ts";
import { boards, runtimeConfig } from "./jobspy.config.ts";

/**
 * Raw record shape emitted by `server/scrape.py` (already NaN-coerced to plain
 * JSON: missing values are `null`, dates are ISO strings, numbers are numbers).
 * Field names mirror JobSpy's DataFrame columns.
 */
export interface JobSpyRecord {
  id?: string | null;
  site?: string | null;
  job_url?: string | null;
  job_url_direct?: string | null;
  title?: string | null;
  company?: string | null;
  location?: string | null;
  date_posted?: string | null;
  job_type?: string | null;
  salary_source?: string | null;
  interval?: string | null;
  min_amount?: number | null;
  max_amount?: number | null;
  currency?: string | null;
  is_remote?: boolean | null;
  job_level?: string | null;
  job_function?: string | null;
  description?: string | null;
  skills?: string[] | string | null;
  company_industry?: string | null;
}

/** One stdin payload for `scrape.py` — a single board, one geo/remote slice. */
export interface ScrapeInput {
  site: string;
  search_terms: string[];
  location: string | null;
  country_indeed: string;
  is_remote: boolean;
  results_wanted: number;
  hours_old: number | null;
  google_search_term: string | null;
  proxies: string[] | null;
  timeout_ms: number;
}

/** The stdout envelope returned by `scrape.py`. */
export interface ScrapeEnvelope {
  ok: boolean;
  site: string;
  count: number;
  errors: string[];
  records: JobSpyRecord[];
}

/** Runs one scrape pass. Injected in tests; defaults to the Python subprocess. */
export type RunScrape = (input: ScrapeInput) => Promise<ScrapeEnvelope>;

export interface ConnectorDeps {
  runScrape: RunScrape;
  /** Cached JobSpy-installed probe; injected in tests to avoid spawning. */
  isJobSpyAvailable?: () => boolean;
}

// ---- field mapping ----

function numOrNull(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;
}

function inferRemote(raw: JobSpyRecord): boolean {
  const hay = `${raw.location ?? ""} ${raw.title ?? ""} ${raw.description ?? ""}`;
  return /\bremote\b/i.test(hay) || /work from home/i.test(hay);
}

/** Free-text salary string for non-yearly intervals (keeps min/max annual-only). */
function formatSalaryRaw(raw: JobSpyRecord): string | null {
  const min = numOrNull(raw.min_amount);
  const max = numOrNull(raw.max_amount);
  if (min == null && max == null) return null;
  const range = min != null && max != null ? `${min}–${max}` : `${min ?? max}`;
  const cur = raw.currency ? `${raw.currency} ` : "";
  const per = raw.interval ? ` ${raw.interval}` : "";
  return `${cur}${range}${per}`.trim();
}

/**
 * Pure map: one JobSpy record -> unified shape. `board` becomes the `source`
 * so cross-source collapse and UI source filters treat each board separately.
 *
 * Salary rule: `interval === "yearly"` -> salaryMin/Max + currency; any other
 * interval -> null min/max + a formatted `salaryRaw` (annual-consistent;
 * `formatSalary()` already prefers `salaryRaw`).
 */
export function mapJobSpyRecord(raw: JobSpyRecord, board: string): NormalizedJob {
  const yearly = raw.interval === "yearly";
  const salaryMin = yearly ? numOrNull(raw.min_amount) : null;
  const salaryMax = yearly ? numOrNull(raw.max_amount) : null;
  const hasYearly = salaryMin != null || salaryMax != null;

  const remote =
    raw.is_remote === true
      ? true
      : raw.is_remote === false
      ? false
      : inferRemote(raw);

  return {
    source: board,
    sourceId: String(raw.id ?? raw.job_url ?? ""),
    title: raw.title ?? "",
    company: raw.company ?? "Unknown",
    location: raw.location ?? null,
    remote,
    tags: Array.isArray(raw.skills) ? raw.skills.map(String) : [],
    category: raw.job_function ?? raw.company_industry ?? null,
    employmentType: raw.job_type ?? null,
    salaryMin,
    salaryMax,
    salaryCurrency: hasYearly ? raw.currency ?? null : null,
    salaryRaw: yearly ? null : formatSalaryRaw(raw),
    url: raw.job_url ?? "",
    description: raw.description ?? null,
    postedAt: toIso(raw.date_posted),
  };
}

// ---- default subprocess runner ----

const SCRIPT_PATH = fileURLToPath(new URL("../scrape.py", import.meta.url));
const MAX_STDOUT = 64 * 1024 * 1024; // 64 MB guard

function python(): string {
  return process.env.JOBSPY_PYTHON || "python3";
}

/** Default `runScrape`: spawn the Python sidecar, one board per call. */
export const defaultRunScrape: RunScrape = (input) =>
  new Promise<ScrapeEnvelope>((resolve, reject) => {
    const child = spawn(python(), [SCRIPT_PATH], {
      stdio: ["pipe", "pipe", "pipe"],
      signal: AbortSignal.timeout(input.timeout_ms),
    });
    let out = "";
    let errOut = "";
    let size = 0;
    let overflow = false;

    child.stdout.on("data", (d: Buffer) => {
      size += d.length;
      if (size > MAX_STDOUT) {
        overflow = true;
        child.kill();
        return;
      }
      out += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      errOut += d.toString();
    });
    child.on("error", (e) =>
      reject(new Error(`[jobspy:${input.site}] spawn failed: ${e.message}`))
    );
    child.on("close", (code) => {
      if (overflow) {
        return reject(
          new Error(`[jobspy:${input.site}] stdout exceeded ${MAX_STDOUT} bytes`)
        );
      }
      if (code !== 0) {
        return reject(
          new Error(
            `[jobspy:${input.site}] scrape.py exited ${code}: ${errOut.slice(0, 500)}`
          )
        );
      }
      try {
        resolve(JSON.parse(out) as ScrapeEnvelope);
      } catch (e) {
        reject(
          new Error(
            `[jobspy:${input.site}] invalid JSON from scrape.py: ${
              (e as Error).message
            } :: ${out.slice(0, 300)}`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify(input));
    child.stdin.end();
  });

// ---- installed probe (cached) ----

let jobspyOk: boolean | undefined;

/** Cached `import jobspy` probe. Ships connectors dormant until JobSpy exists. */
export function isJobSpyInstalled(): boolean {
  if (jobspyOk === undefined) {
    try {
      const r = spawnSync(python(), ["-c", "import jobspy"], { timeout: 15000 });
      jobspyOk = r.status === 0;
    } catch {
      jobspyOk = false;
    }
  }
  return jobspyOk;
}

// ---- connector factory ----

export function makeJobSpyConnector(
  board: BoardConfig,
  cfg: JobSpyRuntimeConfig,
  deps: ConnectorDeps
): Connector {
  const available = deps.isJobSpyAvailable ?? isJobSpyInstalled;
  return {
    name: board.site,
    label: board.label,
    enabled: () => board.enabled && available(),
    async fetch() {
      const collected: NormalizedJob[] = [];
      const errors: string[] = [];
      for (const variant of board.variants) {
        // A throw here (catastrophic subprocess failure) propagates and the
        // refresh service records this board as "error" — by design.
        const env = await deps.runScrape({
          site: board.site,
          search_terms: cfg.targetRoles,
          location: variant.location,
          country_indeed: variant.countryIndeed,
          is_remote: variant.isRemote,
          results_wanted: cfg.resultsWanted,
          hours_old: cfg.hoursOld,
          google_search_term: variant.googleSearchTerm ?? null,
          proxies: cfg.proxies,
          timeout_ms: cfg.timeoutMs,
        });
        if (env.errors?.length) errors.push(...env.errors);
        for (const r of env.records) collected.push(mapJobSpyRecord(r, board.site));
      }
      // Per-term/429 errors are non-fatal: keep partial records, log per-board.
      if (errors.length) console.error(`[jobspy:${board.site}]`, errors.join(" | "));

      // Variants overlap (India + remote can both surface a posting) -> de-dupe.
      const seen = new Set<string>();
      const unique: NormalizedJob[] = [];
      for (const j of collected) {
        const k = `${j.source}:${j.sourceId}`;
        if (seen.has(k)) continue;
        seen.add(k);
        unique.push(j);
      }
      return unique;
    },
  };
}

/**
 * Assembled JobSpy connectors — one per board. Intentionally NOT added to
 * `registry.ts`: scraping is slow/rate-limited, so it only runs on its own
 * conservative cron (`npm run fetch:jobspy`) and inside the ⚡ pipeline
 * (jittered, gated by PIPELINE_SCRAPE) — never on the fast ↻ refresh.
 */
export const jobSpyConnectors: Connector[] = boards.map((b) =>
  makeJobSpyConnector(b, runtimeConfig, { runScrape: defaultRunScrape })
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wrap each board's `fetch` with a small random pre-delay. `refresh` runs
 * connectors sequentially, so this spaces out subprocess spawns instead of
 * firing every scraper back-to-back (which gets blocked faster).
 */
export function jittered(connectors: Connector[]): Connector[] {
  return connectors.map((c) => ({
    ...c,
    fetch: async () => {
      await sleep(1500 + Math.floor(Math.random() * 4000)); // 1.5–5.5s
      return c.fetch();
    },
  }));
}
