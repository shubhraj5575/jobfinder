import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { extractText, getDocumentProxy } from "unpdf";
import type { DbHandle } from "../db/index.ts";
import { ARCHETYPES, ProfileSchema, getProfile, saveProfile, type Profile, type ProfileRow } from "./profile.ts";
import { getProvider, type LlmProvider } from "./llm/index.ts";

/** Repo root — this file lives at server/services/, so two dirs up. */
const REPO_ROOT = join(import.meta.dirname, "..", "..");

/** Output cap for the single parse call (mirrors SCORE_MAX_TOKENS /
 *  TAILOR_MAX_TOKENS). Gemini's adapter default (2048) risks truncated JSON on
 *  a real multi-page resume; 4096 comfortably fits the structured profile. */
const MAX_TOKENS = Number(process.env.RESUME_PARSE_MAX_TOKENS) > 0
  ? Number(process.env.RESUME_PARSE_MAX_TOKENS)
  : 4096;

/** ~12k chars ≈ ~3k tokens of resume text — covers a dense 2–3 page resume
 *  while keeping the prompt well inside free-tier context budgets. */
const RESUME_TEXT_MAX_CHARS = 12000;

/**
 * Resolve which PDF to parse: RESUME_PDF_PATH env if set, else the most
 * recently modified *.pdf directly under the repo root. Throws a clear error
 * if neither is available — callers (the route) turn this into a 500.
 */
export async function resolveResumePdfPath(): Promise<string> {
  const envPath = process.env.RESUME_PDF_PATH?.trim();
  if (envPath) return envPath;

  const entries = await readdir(REPO_ROOT);
  const pdfNames = entries.filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (!pdfNames.length) {
    throw new Error(
      "No resume PDF found: set RESUME_PDF_PATH or place a .pdf file at the repo root."
    );
  }

  const withMtime = await Promise.all(
    pdfNames.map(async (name) => {
      const full = join(REPO_ROOT, name);
      const s = await stat(full);
      return { full, mtimeMs: s.mtimeMs };
    })
  );
  withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return withMtime[0].full;
}

/** Collapse whitespace/newlines the way PDF text extraction tends to produce. */
function normalizeWhitespace(s: string): string {
  return s.replace(/[ \t\f\v]+/g, " ").replace(/\n{2,}/g, "\n").trim();
}

/**
 * Extract normalized text from a resume PDF via unpdf (pdf.js under the hood,
 * no native deps). Pass an explicit path, or omit to resolve one automatically.
 * Throws a clear error on an unreadable file or a PDF with no extractable text
 * (e.g. a scanned image with no OCR layer).
 */
export async function extractResumeText(path?: string): Promise<string> {
  const pdfPath = path ?? (await resolveResumePdfPath());

  let buf: Buffer;
  try {
    buf = await readFile(pdfPath);
  } catch (e) {
    throw new Error(
      `Couldn't read resume PDF at ${pdfPath}: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  let text: string;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const result = await extractText(pdf, { mergePages: true });
    // unpdf's mergePages:true returns a single string; guard the array shape
    // too in case a future version reverts the default.
    text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
  } catch (e) {
    throw new Error(
      `Couldn't parse resume PDF at ${pdfPath}: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  const normalized = normalizeWhitespace(text);
  if (!normalized) {
    throw new Error(
      `Resume PDF at ${pdfPath} produced no extractable text (scanned image with no text layer?).`
    );
  }
  return normalized;
}

const ARCHETYPE_DESCRIPTIONS: Record<string, string> = {
  ai_pm: "AI Product Manager — owns AI/ML-powered product features end to end.",
  pm_apm: "Product / Associate PM — general product management, roadmapping, discovery.",
  ai_engineer: "AI Product Engineer — builds AI features, hands-on with LLMs/ML pipelines.",
  business_data_analyst: "Business / Data Analyst — analytics, dashboards, SQL, business insight.",
  strategy_consulting: "Strategy / Consulting — case work, market/competitive analysis, advisory.",
  bizops_operations: "BizOps / Operations — cross-functional execution, process, operations.",
};

/** Parse the model's JSON, tolerating ```json fences and surrounding prose
 *  (same tolerance pattern as scoring.ts parseScore / tailoring.ts parseDocs). */
function extractJson(text: string): unknown {
  let raw = text.trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  else {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  }
  return JSON.parse(raw);
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function buildParsePrompt(text: string): string {
  const archetypeList = ARCHETYPES.map((a) => `"${a}" (${ARCHETYPE_DESCRIPTIONS[a]})`).join("\n");
  return [
    "You extract structured candidate data from a resume's raw text.",
    "Return ONLY compact JSON, no prose, with this exact shape:",
    `{"summary": <1-2 sentence professional summary>,`,
    `"targetRoles": [<job title strings the candidate is suited for>],`,
    `"targetArchetypes": [<zero or more of the enum values below that best fit>],`,
    `"skills": [<short skill strings>],`,
    `"experiences": [{"company": "", "title": "", "period": "", "achievements": [""]}],`,
    `"education": [{"school": "", "degree": "", "period": ""}]}`,
    "",
    "Allowed targetArchetypes enum values (use ONLY these exact strings):",
    archetypeList,
    "",
    "RESUME TEXT:",
    truncate(text, RESUME_TEXT_MAX_CHARS),
  ].join("\n");
}

/**
 * One LLM call: turn extracted resume text into resume-derivable Profile
 * fields (summary/targetRoles/targetArchetypes/skills/experiences/education).
 * Invalid archetypes returned by the model are filtered out rather than
 * failing the whole parse (a model hallucinating one bad enum value shouldn't
 * block the rest of a perfectly good extraction).
 */
export async function parseResumeToProfile(text: string, provider: LlmProvider): Promise<Profile> {
  const raw = await provider.complete(buildParsePrompt(text), {
    responseJson: true,
    maxTokens: MAX_TOKENS,
  });
  const obj = extractJson(raw) as Record<string, unknown>;

  const validArchetypes = Array.isArray(obj.targetArchetypes)
    ? obj.targetArchetypes.filter(
        (a): a is (typeof ARCHETYPES)[number] =>
          typeof a === "string" && (ARCHETYPES as readonly string[]).includes(a)
      )
    : [];

  // Validate only the resume-derivable shape here; preferences are filled by
  // ProfileSchema's own defaults (partial LLM output must not fail validation).
  return ProfileSchema.parse({
    summary: obj.summary,
    targetRoles: obj.targetRoles,
    targetArchetypes: validArchetypes,
    skills: obj.skills,
    experiences: obj.experiences,
    education: obj.education,
  });
}

export interface SyncResumeResult {
  /** The profile freshly parsed from the PDF (pre-merge), for the preview. */
  parsed: Profile;
  /** parsed merged with the existing profile per the merge rules below. */
  merged: Profile;
  /** The profile as it stood before this sync (null if none saved yet). */
  current: Profile | null;
}

/**
 * Merge freshly parsed resume fields with the existing saved profile.
 *
 * Design decision (do not change without re-reading the task spec):
 *  - summary/skills/experiences/education: ALWAYS come from the parse — the
 *    resume is the source of truth for these.
 *  - targetRoles/targetArchetypes: keep the user's EXISTING values if
 *    non-empty; only adopt the parsed values when the existing ones are
 *    empty (first sync, or a user who never set them).
 *  - preferences: NEVER taken from the LLM. Keep the existing profile's
 *    preferences verbatim, or the schema default when there is no existing
 *    profile. Preferences (geo/remoteOk/salary/workAuth/notice) are the
 *    user's own settings, not something a resume PDF can state reliably.
 */
function mergeProfiles(parsed: Profile, current: Profile | null): Profile {
  const merged: Profile = {
    resumeText: current?.resumeText,
    summary: parsed.summary,
    targetRoles: current?.targetRoles?.length ? current.targetRoles : parsed.targetRoles,
    targetArchetypes: current?.targetArchetypes?.length
      ? current.targetArchetypes
      : parsed.targetArchetypes,
    skills: parsed.skills,
    experiences: parsed.experiences,
    education: parsed.education,
    preferences: current?.preferences ?? ProfileSchema.parse({}).preferences,
  };
  return ProfileSchema.parse(merged);
}

export interface SyncResumeOpts {
  dryRun: boolean;
  /** Inject a provider (e.g. MockProvider in tests). Omitted → getProvider();
   *  if none is configured either, syncResumeProfile throws (the route
   *  pre-checks and returns 503 before that can happen). */
  provider?: LlmProvider | null;
  /** Explicit PDF path; omit to resolve automatically. */
  pdfPath?: string;
}

/**
 * Orchestrates a full resume → profile sync: extract PDF text → one LLM call
 * to structure it → merge with the existing saved profile → save (unless
 * dryRun). Returns the same {parsed, merged, current} preview payload either
 * way, plus the saved row when not a dry run.
 *
 * NOTE: saving a changed profile automatically invalidates every cached job
 * score, because scoring's cache key is (jobId, jobHash, profileHash) and the
 * profileHash changes whenever the saved profile JSON changes (see
 * scoring.ts profileHashOf). That's intended here — re-scores are bounded by
 * SCORE_BATCH_MAX per run, so this doesn't cause an unbounded LLM burst.
 */
export async function syncResumeProfile(
  db: DbHandle,
  opts: SyncResumeOpts
): Promise<SyncResumeResult & { saved?: ProfileRow }> {
  const provider = opts.provider ?? getProvider();
  if (!provider) throw new Error("No LLM provider configured");

  // Resolve the PDF exactly once so the text we parse and the filePath we
  // save can never disagree (no double repo-root scan, no TOCTOU window).
  const pdfPath = opts.pdfPath ?? (await resolveResumePdfPath());
  const text = await extractResumeText(pdfPath);
  const parsed = await parseResumeToProfile(text, provider);

  const currentRow = await getProfile(db);
  const current = currentRow?.profile ?? null;
  const merged = mergeProfiles(parsed, current);

  if (opts.dryRun) {
    return { parsed, merged, current };
  }

  const saved = await saveProfile(db, merged, pdfPath);
  return { parsed, merged, current, saved };
}

/**
 * Persist a previously previewed merged profile EXACTLY as the user approved
 * it — no second LLM parse. (A re-parse at temperature > 0 could produce a
 * different profile from the one the user confirmed, and it would double
 * quota use.) Validates via ProfileSchema (a bad payload throws ZodError →
 * 422 via classifyError) and links the resume PDF as filePath. The same
 * score-cache invalidation note as syncResumeProfile applies.
 */
export async function commitMergedProfile(
  db: DbHandle,
  merged: unknown,
  pdfPath?: string
): Promise<{ merged: Profile; saved: ProfileRow }> {
  const profile = ProfileSchema.parse(merged);
  const path = pdfPath ?? (await resolveResumePdfPath());
  const saved = await saveProfile(db, profile, path);
  return { merged: profile, saved };
}

/**
 * Map a sync-resume failure to an HTTP status + user-facing message. LLM
 * output that fails profile validation is 422 — not the client's fault (400)
 * and not a plain server bug (500). Everything else (missing/unreadable PDF,
 * provider HTTP errors) surfaces as 500 with its own message.
 */
export function classifyError(e: unknown): { status: number; message: string } {
  if (e instanceof z.ZodError) {
    return {
      status: 422,
      message: "The AI couldn't extract a valid profile from the PDF — try again.",
    };
  }
  return { status: 500, message: e instanceof Error ? e.message : String(e) };
}
