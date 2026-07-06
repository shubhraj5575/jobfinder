import * as chrono from "chrono-node";

export interface DeadlineExtraction {
  deadline: string | null;
  source: "regex" | "none";
}

const LABEL_PATTERN =
  String.raw`(?:apply\s+by|apply\s+before|application(?:s)?\s+deadline|deadline|applications?\s+(?:close|closing|will\s+close|are\s+closing)|last\s+date(?:\s+to\s+apply)?|closing\s+date|closes(?:\s+on)?|submit\s+by)`;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function referenceDate(postedAt: string | null | undefined): Date {
  const parsed = postedAt ? new Date(postedAt) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function candidateSnippets(description: string): string[] {
  const snippets: string[] = [];
  const seen = new Set<string>();
  const labelRe = new RegExp(
    String.raw`\b${LABEL_PATTERN}\b\s*(?:is|on|:|-)?\s*([^\n\r]{0,140})`,
    "gi"
  );

  for (const match of description.matchAll(labelRe)) {
    const raw = match[1] ?? "";
    const sentence = raw.split(/(?<=[.!?])\s+(?=[A-Z])/)[0]?.trim() ?? "";
    if (!sentence) continue;
    const key = sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    snippets.push(sentence);
  }
  return snippets;
}

function parsedCandidate(
  result: chrono.ParsedResult,
  posted: Date
): { output: string; compareMs: number } | null {
  const start = result.start;
  const year = start.get("year");
  const month = start.get("month");
  const day = start.get("day");
  if (!year || !month || !day) return null;

  const hasTime = start.isCertain("hour");
  const hour = hasTime ? start.get("hour") ?? 0 : 23;
  const minute = hasTime ? start.get("minute") ?? 0 : 59;
  const second = hasTime ? start.get("second") ?? 0 : 59;
  const compareMs = Date.UTC(year, month - 1, day, hour, minute, second);

  const max = new Date(posted);
  max.setUTCFullYear(max.getUTCFullYear() + 1);
  if (compareMs < posted.getTime() || compareMs > max.getTime()) return null;

  if (!hasTime) {
    return { output: `${year}-${pad(month)}-${pad(day)}`, compareMs };
  }
  return {
    output: new Date(Date.UTC(year, month - 1, day, hour, minute, second)).toISOString(),
    compareMs,
  };
}

export function extractDeadline(
  description: string | null | undefined,
  postedAt: string | null | undefined
): DeadlineExtraction {
  if (!description?.trim()) return { deadline: null, source: "none" };

  const posted = referenceDate(postedAt);
  const found: Array<{ output: string; compareMs: number }> = [];
  for (const snippet of candidateSnippets(description)) {
    const results = chrono.parse(snippet, posted, { forwardDate: true });
    for (const result of results) {
      const parsed = parsedCandidate(result, posted);
      if (parsed) found.push(parsed);
    }
  }

  if (!found.length) return { deadline: null, source: "none" };
  found.sort((a, b) => a.compareMs - b.compareMs);
  return { deadline: found[0].output, source: "regex" };
}
