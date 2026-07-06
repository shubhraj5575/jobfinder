import { describe, it, expect } from "vitest";
import { extractDeadline } from "./deadline.ts";

const POSTED = "2026-07-01T00:00:00.000Z";

describe("extractDeadline", () => {
  it("extracts an apply-by date", () => {
    expect(extractDeadline("Apply by July 20, 2026 for consideration.", POSTED)).toEqual({
      deadline: "2026-07-20",
      source: "regex",
    });
  });

  it("extracts applications-close wording", () => {
    expect(extractDeadline("Applications close on 15 August 2026.", POSTED)).toEqual({
      deadline: "2026-08-15",
      source: "regex",
    });
  });

  it("extracts last-date numeric wording", () => {
    expect(extractDeadline("Last date to apply: 31/07/2026", POSTED)).toEqual({
      deadline: "2026-07-31",
      source: "regex",
    });
  });

  it("extracts relative labeled deadlines from the posted date", () => {
    expect(extractDeadline("Applications close in two weeks.", POSTED)).toEqual({
      deadline: "2026-07-15",
      source: "regex",
    });
  });

  it("returns none for text without a deadline", () => {
    expect(
      extractDeadline("No deadline. Founded in 2020 and the cohort starts September 2026.", POSTED)
    ).toEqual({ deadline: null, source: "none" });
  });

  it("rejects dates before the posting date", () => {
    expect(extractDeadline("Deadline: January 1, 2026.", POSTED)).toEqual({
      deadline: null,
      source: "none",
    });
  });

  it("rejects dates more than a year out", () => {
    expect(extractDeadline("Applications close on August 1, 2028.", POSTED)).toEqual({
      deadline: null,
      source: "none",
    });
  });
});
