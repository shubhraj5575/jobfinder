/**
 * Free (no-LLM) eligibility pre-screen, run against every job at refresh time.
 * The candidate is an Indian citizen and a fresher (0–2 yrs), so listings that
 * demand US citizenship / clearance / no-sponsorship work auth, senior titles,
 * or 4+ years experience can never be applied to — screening them out here
 * keeps them away from the (quota-limited) LLM scorer entirely.
 *
 * Pure string matching — conservative on purpose. "blocked" must mean the user
 * literally cannot apply; anything merely suspicious is "review" so the LLM
 * still scores it and the UI shows a ⚠️ chip.
 */

export type EligibilityStatus = "pass" | "review" | "blocked";

export interface EligibilityScreen {
  status: EligibilityStatus;
  reasons: string[];
}

interface ScreenInput {
  title: string;
  location?: string | null;
  description?: string | null;
}

/** [reason, pattern] pairs that make a listing un-appliable for this profile. */
const BLOCKERS: [string, RegExp][] = [
  [
    "US citizenship required",
    /u\.?s\.?\s+citizenship|u\.?s\.?\s+citizens?\s+(only|required)|must\s+be\s+(a\s+)?u\.?s\.?\s+citizen|only\s+u\.?s\.?\s+citizens/i,
  ],
  ["security clearance required", /security\s+clearance|\bts\/?sci\b|top\s+secret|public\s+trust/i],
  [
    "green card / permanent residency required",
    /green\s*card\s+(holders?\s+)?(only|required)|permanent\s+residents?\s+(only|required)|\bgc\/?usc\b|\busc\/?gc\b/i,
  ],
  [
    "no visa sponsorship",
    /(no|not|cannot|unable\s+to|will\s+not|won'?t|do(es)?\s+not)\s+(be\s+able\s+to\s+)?(provide|offer|sponsor)\w*\s+(work\s+)?(visa|visas|sponsorship)|without\s+(the\s+need\s+for\s+)?(visa\s+)?sponsorship|sponsorship\s+is\s+not\s+(available|offered|provided)|(unable|not\s+able)\s+to\s+sponsor/i,
  ],
  [
    "US/UK/EU work authorization required",
    /authori[sz]ed\s+to\s+work\s+in\s+the\s+(u\.?s\.?a?\.?|united\s+states|u\.?k\.?|united\s+kingdom|eu|europe)\b|\b(us|uk|eu|emea)\s+work\s+authori[sz]ation\s+(is\s+)?required/i,
  ],
  ["explicitly US-only", /\b(usa?|united\s+states)\s+only\b|\bonly\s+open\s+to\s+.{0,20}(usa?|united\s+states)/i],
];

/** Senior-level title words a fresher can't apply for ("lead gen" excluded).
 *  "group" is phrase-scoped to Group (Product) Manager/PM — a bare \bgroup\b
 *  would block "Data Analyst, Payments Group" / "… - Adani Group". */
const SENIOR_TITLE =
  /\b(senior|sr\.?|staff|principal|director|head|vp|vice\s+president|chief)\b|\blead\b(?!\s*(gen\b|generation))|\bgroup\s+(product\s+)?(manager|pm)\b/i;

/** Explicit minimum-experience phrasings; the number is capture group 1. */
const MIN_YEARS_PATTERNS: RegExp[] = [
  /(?:minimum|min\.?|at\s+least)\s+(?:of\s+)?(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi,
  /(\d{1,2})\s*\+\s*(?:years?|yrs?)[^.\n]{0,60}\bexperience\b/gi,
  /requires?\s+(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi,
];

/** Signals that a "remote" role is probably US-scoped (not necessarily closed). */
const US_REMOTE_HINTS: [string, RegExp][] = [
  ["remote but US-located", /\b(usa?|united\s+states)\b/i],
];

function maxRequiredYears(text: string): number | null {
  let max: number | null = null;
  for (const re of MIN_YEARS_PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && (max === null || n > max)) max = n;
    }
  }
  return max;
}

/** Screen one job. Never throws; missing fields are treated as empty. */
export function screenJob(job: ScreenInput): EligibilityScreen {
  const title = job.title ?? "";
  const location = job.location ?? "";
  const description = job.description ?? "";
  const text = `${title}\n${location}\n${description}`;

  const blocked: string[] = [];
  const review: string[] = [];

  for (const [reason, re] of BLOCKERS) {
    if (re.test(text)) blocked.push(reason);
  }

  if (SENIOR_TITLE.test(title)) blocked.push("senior-level title (profile is fresher)");

  const years = maxRequiredYears(description);
  if (years !== null && years >= 4) blocked.push(`requires ${years}+ years experience`);
  else if (years === 3) review.push("asks for ~3 years experience");

  for (const [reason, re] of US_REMOTE_HINTS) {
    if (re.test(location)) review.push(reason);
  }

  if (blocked.length) return { status: "blocked", reasons: blocked };
  if (review.length) return { status: "review", reasons: review };
  return { status: "pass", reasons: [] };
}
