import { getProvider, type LlmProvider } from "../llm/index.ts";

export const EMAIL_LABELS = [
  "rejection",
  "offer",
  "interview",
  "applied_confirmation",
  "other",
] as const;
export type EmailLabel = (typeof EMAIL_LABELS)[number];

export interface EmailClassification {
  label: EmailLabel;
  confidence: number;
}

export interface ClassifyEmailInput {
  fromAddress?: string | null;
  subject?: string | null;
  bodyText?: string | null;
}

const REJECTION = [
  /\bnot selected\b/i,
  /\bmoving forward with candidates whose experience is closer\b/i,
  /\bnot be moving forward\b/i,
  /\bdecided to move forward with other candidates\b/i,
  /\bunable to proceed\b/i,
  /\bwill not proceed\b/i,
  /\bnot progress(?:ing)?\b/i,
  /\bunsuccessful\b/i,
  /\bunfortunately\b[\s\S]{0,160}\b(?:not|unable|other candidates|move forward)\b/i,
  /\breceived many applications\b[\s\S]{0,200}\bnot selected\b/i,
];

const OFFER = [
  /\boffer letter\b/i,
  /\bpleased to offer\b/i,
  /\bwe are excited to offer\b/i,
  /\bcongratulations\b[\s\S]{0,120}\boffer\b/i,
];

const INTERVIEW = [
  /\binterview\b/i,
  /\bphone screen\b/i,
  /\btechnical screen\b/i,
  /\bschedule (?:a|an|your)\b/i,
  /\bavailability\b[\s\S]{0,120}\b(?:call|chat|interview)\b/i,
  /\breschedul(?:e|ing|ed)\b/i,
  /\bcalendly\b/i,
];

const APPLIED = [
  /\bapplication (?:has been )?received\b/i,
  /\breceived your application\b/i,
  /\bthank you for applying\b/i,
  /\bsuccessfully submitted\b/i,
  /\bwe have your application\b/i,
];

function textOf(input: ClassifyEmailInput): string {
  return [input.fromAddress, input.subject, input.bodyText].filter(Boolean).join("\n");
}

function regexClassify(input: ClassifyEmailInput): EmailClassification {
  const text = textOf(input);
  if (REJECTION.some((r) => r.test(text))) return { label: "rejection", confidence: 0.95 };
  if (OFFER.some((r) => r.test(text))) return { label: "offer", confidence: 0.95 };
  if (INTERVIEW.some((r) => r.test(text))) return { label: "interview", confidence: 0.9 };
  if (APPLIED.some((r) => r.test(text))) {
    return { label: "applied_confirmation", confidence: 0.9 };
  }
  return { label: "other", confidence: 0.45 };
}

function parseLlmClassification(text: string): EmailClassification | null {
  let raw = text.trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  else {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  }
  const obj = JSON.parse(raw);
  const label = EMAIL_LABELS.includes(obj.label) ? obj.label : null;
  const confidence = Math.max(0, Math.min(1, Number(obj.confidence)));
  if (!label || !Number.isFinite(confidence)) return null;
  return { label, confidence };
}

export async function classifyEmail(
  input: ClassifyEmailInput,
  opts: { provider?: LlmProvider | null; threshold?: number } = {}
): Promise<EmailClassification> {
  const first = regexClassify(input);
  const threshold = opts.threshold ?? 0.75;
  if (first.confidence >= threshold) return first;

  const provider = opts.provider !== undefined ? opts.provider : getProvider();
  if (!provider) return first;

  const prompt = [
    "Classify this job-application email.",
    "Return ONLY compact JSON:",
    `{"label":<one of ${EMAIL_LABELS.join("|")}>, "confidence":<0..1>}`,
    "Use rejection > offer > interview > applied_confirmation > other when multiple signals appear.",
    "",
    `From: ${input.fromAddress ?? ""}`,
    `Subject: ${input.subject ?? ""}`,
    "Body:",
    (input.bodyText ?? "").slice(0, 5000),
  ].join("\n");

  try {
    return parseLlmClassification(
      await provider.complete(prompt, { responseJson: true, maxTokens: 200, timeoutMs: 10_000 })
    ) ?? first;
  } catch {
    return first;
  }
}
