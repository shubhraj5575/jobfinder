import type { LlmProvider } from "./llm/types.ts";

/**
 * Pure ATS (applicant-tracking-system) keyword coverage service. String in,
 * result out — no db/, no network by default. Used by P1.2 to score tailored
 * resumes against the job description and retry generation when coverage is
 * weak, and reusable by the P4 worker for the same purpose.
 *
 * `atsScore` optionally blends in embedding similarity via an injected
 * LlmProvider's `embed()` — but ANY failure (missing embed, throw, timeout,
 * malformed output) degrades silently to pure keyword coverage. Coverage
 * alone is always a valid, deterministic result.
 */

export interface AtsKeyword {
  term: string;
  weight: number;
}

export interface CoverageResult {
  score: number;
  matched: string[];
  missing: string[];
}

export interface AtsResult extends CoverageResult {
  /** Present only when method === "blended". */
  blended?: number;
  method: "coverage" | "blended";
}

/** Cap on the number of keywords extractKeywords returns (top-N by weight). */
export const KEYWORD_CAP = 30;

/** Blend weights for atsScore — named so P1.2/tests can reference them. */
export const COVERAGE_WEIGHT = 0.7;
export const EMBED_WEIGHT = 0.3;

/** Boost multiplier applied to lexicon terms' frequency-based weight. */
const LEXICON_BOOST = 3;

/**
 * Curated English stopwords — closed-class words with no signal for ATS
 * matching. Deliberately conservative (common function words only) so we
 * don't accidentally eat real skill terms.
 */
const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "so", "than",
  "as", "of", "in", "on", "at", "by", "for", "with", "about", "against",
  "between", "into", "through", "during", "before", "after", "above", "below",
  "to", "from", "up", "down", "out", "off", "over", "under", "again", "further",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "having", "do", "does", "did", "doing", "will", "would", "should", "could",
  "can", "may", "might", "must", "shall", "this", "that", "these", "those",
  "i", "you", "he", "she", "it", "we", "they", "them", "their", "our", "your",
  "his", "her", "its", "who", "whom", "which", "what", "when", "where", "why",
  "how", "all", "any", "both", "each", "few", "more", "most", "other", "some",
  "such", "no", "nor", "not", "only", "own", "same", "too", "very", "just",
  "not", "s", "t", "don", "now", "also", "into", "per", "etc", "using",
]);

/**
 * JD boilerplate — real English words (not stopwords) that appear in nearly
 * every job posting and carry no differentiating ATS signal. Kept separate
 * from STOPWORDS because these are semantically meaningful words, just noisy
 * in this specific (job description) context.
 */
const JD_NOISE = new Set([
  "experience", "experienced", "work", "working", "works", "worked", "team",
  "teams", "role", "roles", "candidate", "candidates", "ability", "abilities",
  "responsibilities", "responsibility", "responsible", "job", "jobs",
  "company", "companies", "position", "positions", "years", "year", "strong",
  "excellent", "skills", "skill", "knowledge", "understanding", "including",
  "required", "requirements", "requirement", "preferred", "plus", "join",
  "looking", "opportunity", "opportunities", "environment", "please",
  "apply", "application", "applicants", "applicant", "qualifications",
  "qualification", "degree", "bachelor", "bachelors", "communication",
  "communications", "background", "related", "help", "helping", "new",
  "across", "within", "must", "good", "high", "level", "levels", "day",
  "daily", "ad-hoc", "adhoc", "independently", "supporting", "support",
  "partnering", "partner", "partners", "broader", "growing", "comfortable",
]);

/**
 * Analyst/PM-relevant hard-skills lexicon. Multiword entries MUST appear here
 * in their normalized (lowercase, punctuation-preserved-where-meaningful)
 * form — normalizeText() strips punctuation, so lookups against JD/resume
 * text run the SAME entries through normalizeTerm() before comparing, keeping
 * both sides consistent (e.g. "a/b testing" -> "a b testing" on both sides).
 */
const CURATED_SKILLS: string[] = [
  "sql", "excel", "python", "r", "tableau", "power bi", "powerpoint", "jira",
  "confluence", "agile", "scrum", "kanban", "a/b testing", "google analytics",
  "looker", "metabase", "snowflake", "dbt", "etl", "api", "rest",
  "product roadmap", "wireframing", "figma", "user research",
  "stakeholder management", "requirements gathering", "process mapping",
  "financial modeling", "forecasting", "dashboards", "kpi", "okr",
  "statistics", "hypothesis testing", "machine learning", "pandas", "numpy",
  // Judgment additions: adjacent analyst/PM skills seen in real BA/DA/PA JDs.
  "data visualization", "sql server", "postgresql", "mysql", "vba",
  "power query", "google sheets", "gap analysis", "business requirements",
  "user stories", "product management", "roadmap", "sprint planning",
  "data modeling", "regression", "power automate", "salesforce", "sap",
  "erp", "crm",
];

/** Strip HTML tags + unescape common entities (mirrors client toText()'s
 *  approach, duplicated here to keep this module dependency-free of any
 *  browser-only sanitizer like DOMPurify). */
function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

/** Lowercase, strip HTML + punctuation (keeping word chars/whitespace only),
 *  collapse whitespace. Used for both JD and resume text so matching is
 *  symmetric. Markdown syntax (**, #, -, `) is punctuation and disappears too. */
function normalizeText(s: string): string {
  return stripHtml(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Run a lexicon term through the same normalization as body text, so a
 *  punctuated entry like "a/b testing" matches what survives normalizeText(). */
function normalizeTerm(term: string): string {
  return normalizeText(term);
}

const NORMALIZED_LEXICON: string[] = CURATED_SKILLS.map(normalizeTerm);

/** Map normalized lexicon key -> original readable spelling (e.g.
 *  "a b testing" -> "a/b testing"), so extractKeywords can match internally
 *  on normalized text but emit the human-readable term for display/lookup. */
const LEXICON_DISPLAY = new Map(CURATED_SKILLS.map((s) => [normalizeTerm(s), s]));

/** Tokenize already-normalized text into words. */
function tokenize(normalized: string): string[] {
  return normalized.length ? normalized.split(" ") : [];
}

function isStopword(tok: string): boolean {
  return STOPWORDS.has(tok) || JD_NOISE.has(tok);
}

/**
 * Extract weighted ATS keywords from a job description.
 *
 * - Normalizes (HTML-stripped, lowercased, punctuation-stripped) text.
 * - Counts unigram + bigram frequency, dropping stopwords/JD-noise (bigrams
 *   only when NEITHER token is a stopword/noise word).
 * - Any CURATED_SKILLS lexicon term found in the JD is always included (even
 *   at frequency 1) with a boosted weight — hard skills matter more than raw
 *   frequency for ATS purposes.
 * - Weights are frequency-based (lexicon-boosted), then min-max normalized to
 *   0–100 so downstream scoring (coverageScore) is stable regardless of JD
 *   length. Capped to the top KEYWORD_CAP by weight.
 */
export function extractKeywords(jobDescription: string): AtsKeyword[] {
  const normalized = normalizeText(jobDescription);
  if (!normalized) return [];

  const tokens = tokenize(normalized);
  const counts = new Map<string, number>();

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!isStopword(tok)) {
      counts.set(tok, (counts.get(tok) ?? 0) + 1);
    }
    if (i < tokens.length - 1) {
      const next = tokens[i + 1];
      if (!isStopword(tok) && !isStopword(next)) {
        const bigram = `${tok} ${next}`;
        counts.set(bigram, (counts.get(bigram) ?? 0) + 1);
      }
    }
  }

  // Lexicon terms are always included, even at frequency 0 occurrences found
  // via substring-in-normalized-text (covers multiword phrases whose pieces
  // may individually be filtered, e.g. none here, but keeps this robust).
  const lexiconHits = new Set<string>();
  for (let i = 0; i < NORMALIZED_LEXICON.length; i++) {
    const normTerm = NORMALIZED_LEXICON[i];
    if (!normTerm) continue;
    const hasIt =
      counts.has(normTerm) ||
      ` ${normalized} `.includes(` ${normTerm} `);
    if (hasIt) {
      lexiconHits.add(normTerm);
      if (!counts.has(normTerm)) counts.set(normTerm, 1);
    }
  }

  if (counts.size === 0) return [];

  const rawWeights = new Map<string, number>();
  for (const [term, freq] of counts) {
    const boosted = lexiconHits.has(term) ? freq * LEXICON_BOOST : freq;
    rawWeights.set(term, boosted);
  }

  const maxWeight = Math.max(...rawWeights.values());
  const entries: AtsKeyword[] = [...rawWeights.entries()].map(([term, w]) => ({
    term: LEXICON_DISPLAY.get(term) ?? term,
    weight: maxWeight > 0 ? Math.round((w / maxWeight) * 100) : 0,
  }));

  entries.sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term));

  return entries.slice(0, KEYWORD_CAP);
}

/** Word-boundary-aware check: does `normalizedBody` contain `normalizedTerm`
 *  as a whole word/phrase (not as a substring of a longer word)? Handles
 *  single-letter/short terms like "r" or "go" correctly. */
function containsTerm(normalizedBody: string, normalizedTerm: string): boolean {
  if (!normalizedTerm) return false;
  const escaped = normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  const re = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
  return re.test(` ${normalizedBody} `);
}

/**
 * Score how well `resumeMarkdown` covers `keywords`.
 *
 * - Resume text is normalized the same way as JD text (HTML/markdown
 *   punctuation stripped), so "**SQL**", bullet lists, and headers don't
 *   interfere with matching.
 * - A keyword matches if its normalized term appears as a whole word/phrase
 *   in the normalized resume (word-boundary aware, so short terms like "r"
 *   don't match inside "research").
 * - score = round(100 * matchedWeight / totalWeight), clamped 0–100.
 * - matched/missing are sorted by weight desc (stable tiebreak: term asc).
 * - Empty keywords => score 100, empty matched/missing: nothing to cover, so
 *   coverage is vacuously complete.
 */
export function coverageScore(resumeMarkdown: string, keywords: AtsKeyword[]): CoverageResult {
  if (keywords.length === 0) {
    return { score: 100, matched: [], missing: [] };
  }

  const normalizedResume = normalizeText(resumeMarkdown);

  const sorted = [...keywords].sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term));

  const matched: string[] = [];
  const missing: string[] = [];
  let matchedWeight = 0;
  let totalWeight = 0;

  for (const kw of sorted) {
    totalWeight += kw.weight;
    const normTerm = normalizeTerm(kw.term);
    if (containsTerm(normalizedResume, normTerm)) {
      matched.push(kw.term);
      matchedWeight += kw.weight;
    } else {
      missing.push(kw.term);
    }
  }

  const score = totalWeight > 0
    ? Math.max(0, Math.min(100, Math.round((100 * matchedWeight) / totalWeight)))
    : 100;

  return { score, matched, missing };
}

/** Cosine similarity between two equal-length numeric vectors. Returns 0 for
 *  degenerate (zero-magnitude) vectors rather than NaN/Infinity. */
function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  const sim = dot / (Math.sqrt(magA) * Math.sqrt(magB));
  return Math.max(-1, Math.min(1, sim));
}

function isValidEmbeddingPair(vectors: unknown): vectors is [number[], number[]] {
  if (!Array.isArray(vectors) || vectors.length !== 2) return false;
  const [a, b] = vectors;
  return (
    Array.isArray(a) && Array.isArray(b) &&
    a.length > 0 && a.length === b.length &&
    a.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    b.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

/**
 * Full ATS score for one (job description, resume) pair. Always computes
 * pure keyword coverage first (deterministic, network-free). If `provider`
 * exposes `embed()`, additionally embeds [jd, resume] and blends in cosine
 * similarity:
 *
 *   blended = round(COVERAGE_WEIGHT * coverage.score + EMBED_WEIGHT * similarity * 100)
 *
 * ANY problem with embedding — no embed(), a throw, a timeout, or malformed
 * output (wrong shape/length, non-finite numbers) — degrades silently to the
 * pure-coverage result (method: "coverage"). An empty JD (no keywords) always
 * short-circuits to the coverage-100 result without calling embed() at all,
 * since there is nothing to blend against.
 */
export async function atsScore(
  jd: string,
  resumeMd: string,
  provider?: LlmProvider | null
): Promise<AtsResult> {
  const keywords = extractKeywords(jd);
  const coverage = coverageScore(resumeMd, keywords);

  if (keywords.length === 0 || !provider?.embed) {
    return { ...coverage, method: "coverage" };
  }

  try {
    const vectors = await provider.embed([jd, resumeMd]);
    if (!isValidEmbeddingPair(vectors)) {
      return { ...coverage, method: "coverage" };
    }
    const [jdVec, resumeVec] = vectors;
    const similarity = cosineSimilarity(jdVec, resumeVec);
    const blended = Math.max(
      0,
      Math.min(100, Math.round(COVERAGE_WEIGHT * coverage.score + EMBED_WEIGHT * similarity * 100))
    );
    return { ...coverage, blended, method: "blended" };
  } catch {
    return { ...coverage, method: "coverage" };
  }
}
