import type { DbHandle } from "../../db/index.ts";
import type { AnswerBankRow } from "../../db/schema.ts";
import { normalizeText } from "../../connectors/normalize.ts";
import type { Profile } from "../profile.ts";
import { upsertAnswer } from "../answerBank.ts";
import { getProvider, type LlmProvider } from "../llm/index.ts";
import type { FillPlan, FormField, FormModel } from "./driver.ts";

export interface UnresolvedField {
  selector: string;
  label: string;
  type: FormField["type"];
  required: boolean;
  reason: string;
}

export interface MappingResult {
  fillPlan: FillPlan;
  unresolved: UnresolvedField[];
}

export interface TailoredDocAsset {
  resumeFilePath?: string | null;
}

function answerMap(rows: AnswerBankRow[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows) {
    if (!row.value) continue;
    map.set(normalizeText(row.key), row.value);
    if (row.label) map.set(normalizeText(row.label), row.value);
  }
  return map;
}

function findAnswer(answers: Map<string, string>, label: string, keys: string[]): string | null {
  const hay = normalizeText(label);
  for (const key of keys) {
    const direct = answers.get(normalizeText(key));
    if (direct) return direct;
  }
  for (const [key, value] of answers) {
    if (hay.includes(key) || key.includes(hay)) return value;
  }
  return null;
}

function standardValue(field: FormField, profile: Profile, answers: Map<string, string>): string | null {
  const label = normalizeText(field.label);
  if (label.includes("first name")) return findAnswer(answers, field.label, ["first_name"]);
  if (label.includes("last name")) return findAnswer(answers, field.label, ["last_name"]);
  if (label.includes("full name") || label === "name") {
    return findAnswer(answers, field.label, ["full_name", "name"]);
  }
  if (label.includes("email")) return findAnswer(answers, field.label, ["email"]);
  if (label.includes("phone") || label.includes("mobile")) {
    return findAnswer(answers, field.label, ["phone", "mobile"]);
  }
  if (label.includes("linkedin")) return findAnswer(answers, field.label, ["linkedin_url", "linkedin"]);
  if (label.includes("website") || label.includes("portfolio")) {
    return findAnswer(answers, field.label, ["website", "portfolio_url", "github"]);
  }
  if (label.includes("salary") || label.includes("compensation")) {
    return findAnswer(answers, field.label, ["expected_salary"]) ?? profile.preferences.salaryExpectation ?? null;
  }
  if (label.includes("notice")) {
    return (
      findAnswer(answers, field.label, ["notice_period"]) ??
      (profile.preferences.noticePeriodDays != null ? `${profile.preferences.noticePeriodDays} days` : null)
    );
  }
  if (label.includes("authorization") || label.includes("authorisation") || label.includes("visa")) {
    return findAnswer(answers, field.label, ["work_authorization", "visa_status"]) ?? profile.preferences.workAuth ?? null;
  }
  if (label.includes("location")) return profile.preferences.geo.join(", ");
  return findAnswer(answers, field.label, []);
}

export function mapApplicationForm(
  form: FormModel,
  profile: Profile,
  answerRows: AnswerBankRow[],
  tailoredDoc: TailoredDocAsset = {}
): MappingResult {
  const answers = answerMap(answerRows);
  const fillPlan: FillPlan = { values: [], uploads: [] };
  const unresolved: UnresolvedField[] = [];

  for (const field of form.fields) {
    const label = normalizeText(field.label);
    if (field.type === "file" || label.includes("resume") || label.includes("cv")) {
      if (tailoredDoc.resumeFilePath) {
        fillPlan.uploads.push({ selector: field.selector, filePath: tailoredDoc.resumeFilePath });
      } else if (field.required) {
        unresolved.push({ ...field, reason: "resume file path missing" });
      }
      continue;
    }

    const value = standardValue(field, profile, answers);
    if (value != null && value !== "") {
      fillPlan.values.push({ selector: field.selector, value });
    } else if (field.required) {
      unresolved.push({ ...field, reason: "no answer-bank match" });
    }
  }

  return { fillPlan, unresolved };
}

function parseDrafts(text: string): Array<{ selector: string; value: string; key?: string; label?: string }> {
  let raw = text.trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  else {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  }
  const obj = JSON.parse(raw);
  return Array.isArray(obj.answers)
    ? obj.answers.filter(
        (a: unknown): a is { selector: string; value: string; key?: string; label?: string } =>
          typeof (a as any)?.selector === "string" && typeof (a as any)?.value === "string"
      )
    : [];
}

export async function resolveUnresolvedWithLlm(
  db: DbHandle,
  unresolved: UnresolvedField[],
  profile: Profile,
  answerRows: AnswerBankRow[],
  opts: { provider?: LlmProvider | null } = {}
): Promise<Array<{ selector: string; value: string }>> {
  if (!unresolved.length) return [];
  const provider = opts.provider !== undefined ? opts.provider : getProvider();
  if (!provider) return [];
  const prompt = [
    "Draft concise answers for unresolved job application fields.",
    "Return ONLY compact JSON: {\"answers\":[{\"selector\":\"...\",\"value\":\"...\",\"key\":\"optional_answer_bank_key\",\"label\":\"optional label\"}]}",
    "Use only the candidate profile and existing answer bank. Do not invent credentials.",
    "",
    "PROFILE:",
    JSON.stringify(profile).slice(0, 5000),
    "",
    "ANSWER BANK:",
    JSON.stringify(answerRows.map((a) => ({ key: a.key, label: a.label, value: a.value }))).slice(0, 3000),
    "",
    "FIELDS:",
    JSON.stringify(unresolved),
  ].join("\n");
  const drafts = parseDrafts(
    await provider.complete(prompt, { responseJson: true, maxTokens: 1200, timeoutMs: 20_000 })
  );
  for (const draft of drafts) {
    await upsertAnswer(db, {
      key: draft.key ?? normalizeText(draft.label ?? draft.selector).replace(/\s+/g, "_"),
      label: draft.label ?? draft.selector,
      value: draft.value,
    });
  }
  return drafts.map((d) => ({ selector: d.selector, value: d.value }));
}
