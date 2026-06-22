import { eq } from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import { answerBank, type AnswerBankRow } from "../db/schema.ts";

/** Canonical application questions, seeded empty for the user to fill in. */
export const CANONICAL_ANSWER_KEYS: { key: string; label: string }[] = [
  { key: "visa_status", label: "Visa status" },
  { key: "work_authorization", label: "Work authorization" },
  { key: "notice_period", label: "Notice period" },
  { key: "expected_salary", label: "Expected salary" },
  { key: "years_experience", label: "Years of experience" },
];

/** Insert any canonical keys not already present. Returns the count added. */
export function seedAnswerBank(db: DbHandle): number {
  const now = new Date().toISOString();
  const existing = new Set(db.select().from(answerBank).all().map((r) => r.key));
  let added = 0;
  for (const { key, label } of CANONICAL_ANSWER_KEYS) {
    if (existing.has(key)) continue;
    db.insert(answerBank).values({ key, label, value: null, updatedAt: now }).run();
    added++;
  }
  return added;
}

export function listAnswers(db: DbHandle): AnswerBankRow[] {
  return db.select().from(answerBank).all();
}

/** Insert or update an answer by key (unique). */
export function upsertAnswer(
  db: DbHandle,
  input: { key: string; label?: string | null; value?: string | null }
): AnswerBankRow {
  const now = new Date().toISOString();
  const existing = db.select().from(answerBank).where(eq(answerBank.key, input.key)).get();
  if (existing) {
    db.update(answerBank)
      .set({
        label: input.label !== undefined ? input.label : existing.label,
        value: input.value !== undefined ? input.value : existing.value,
        updatedAt: now,
      })
      .where(eq(answerBank.key, input.key))
      .run();
  } else {
    db.insert(answerBank)
      .values({ key: input.key, label: input.label ?? null, value: input.value ?? null, updatedAt: now })
      .run();
  }
  return db.select().from(answerBank).where(eq(answerBank.key, input.key)).get()!;
}

export function deleteAnswer(db: DbHandle, key: string): boolean {
  const removed = db.delete(answerBank).where(eq(answerBank.key, key)).returning().get();
  return Boolean(removed);
}
