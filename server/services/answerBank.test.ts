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
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("answerBank service", () => {
  it("seeds the canonical keys and is idempotent", async () => {
    const added = await seedAnswerBank(bundle.db);
    expect(added).toBe(CANONICAL_ANSWER_KEYS.length);
    expect(await seedAnswerBank(bundle.db)).toBe(0);
    expect((await listAnswers(bundle.db)).length).toBe(CANONICAL_ANSWER_KEYS.length);
  });

  it("upsert sets a value and updates in place", async () => {
    await seedAnswerBank(bundle.db);
    await upsertAnswer(bundle.db, { key: "expected_salary", value: "₹40L" });
    expect((await listAnswers(bundle.db)).find((a) => a.key === "expected_salary")?.value).toBe("₹40L");
    await upsertAnswer(bundle.db, { key: "expected_salary", value: "₹45L" });
    expect((await listAnswers(bundle.db)).find((a) => a.key === "expected_salary")?.value).toBe("₹45L");
    // still one row for that key
    expect((await listAnswers(bundle.db)).filter((a) => a.key === "expected_salary").length).toBe(1);
  });

  it("upsert inserts a brand-new key", async () => {
    await upsertAnswer(bundle.db, { key: "linkedin_url", label: "LinkedIn", value: "https://…" });
    expect((await listAnswers(bundle.db)).find((a) => a.key === "linkedin_url")?.label).toBe("LinkedIn");
  });

  it("delete removes a key", async () => {
    await seedAnswerBank(bundle.db);
    await deleteAnswer(bundle.db, "visa_status");
    expect((await listAnswers(bundle.db)).find((a) => a.key === "visa_status")).toBeUndefined();
  });
});
