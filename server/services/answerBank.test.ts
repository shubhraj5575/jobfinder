import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import {
  seedAnswerBank,
  listAnswers,
  upsertAnswer,
  deleteAnswer,
  CANONICAL_ANSWER_KEYS,
} from "./answerBank.ts";

let bundle: DbBundle;
beforeEach(() => {
  bundle = createDb(":memory:");
});

describe("answerBank service", () => {
  it("seeds the canonical keys and is idempotent", () => {
    const added = seedAnswerBank(bundle.db);
    expect(added).toBe(CANONICAL_ANSWER_KEYS.length);
    expect(seedAnswerBank(bundle.db)).toBe(0);
    expect(listAnswers(bundle.db).length).toBe(CANONICAL_ANSWER_KEYS.length);
  });

  it("upsert sets a value and updates in place", () => {
    seedAnswerBank(bundle.db);
    upsertAnswer(bundle.db, { key: "expected_salary", value: "₹40L" });
    expect(listAnswers(bundle.db).find((a) => a.key === "expected_salary")?.value).toBe("₹40L");
    upsertAnswer(bundle.db, { key: "expected_salary", value: "₹45L" });
    expect(listAnswers(bundle.db).find((a) => a.key === "expected_salary")?.value).toBe("₹45L");
    // still one row for that key
    expect(listAnswers(bundle.db).filter((a) => a.key === "expected_salary").length).toBe(1);
  });

  it("upsert inserts a brand-new key", () => {
    upsertAnswer(bundle.db, { key: "linkedin_url", label: "LinkedIn", value: "https://…" });
    expect(listAnswers(bundle.db).find((a) => a.key === "linkedin_url")?.label).toBe("LinkedIn");
  });

  it("delete removes a key", () => {
    seedAnswerBank(bundle.db);
    deleteAnswer(bundle.db, "visa_status");
    expect(listAnswers(bundle.db).find((a) => a.key === "visa_status")).toBeUndefined();
  });
});
