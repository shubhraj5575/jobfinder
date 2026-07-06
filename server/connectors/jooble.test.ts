import { describe, it, expect } from "vitest";
import { jooble, joobleBody, mapJooble } from "./jooble.ts";

describe("jooble connector", () => {
  it("skips cleanly when unkeyed", () => {
    const prev = process.env.JOOBLE_API_KEY;
    delete process.env.JOOBLE_API_KEY;
    expect(jooble.enabled()).toBe(false);
    process.env.JOOBLE_API_KEY = prev;
  });

  it("builds role/location request bodies", () => {
    expect(joobleBody("Business Analyst", "India")).toEqual({
      keywords: "Business Analyst",
      location: "India",
    });
    expect(joobleBody("Business Analyst remote", null)).toEqual({
      keywords: "Business Analyst remote",
      location: "",
    });
  });

  it("maps Jooble jobs to the normalized shape", () => {
    const job = mapJooble({
      id: 123,
      title: "Business Analyst",
      company: "Acme",
      location: "Bengaluru, India",
      snippet: "Remote-friendly analyst role",
      salary: "INR 20L",
      type: "Full-time",
      link: "https://jooble.org/j/123",
      updated: "2026-07-01T00:00:00Z",
    });
    expect(job).toMatchObject({
      source: "jooble",
      sourceId: "123",
      title: "Business Analyst",
      company: "Acme",
      remote: true,
      salaryRaw: "INR 20L",
      employmentType: "Full-time",
      postedAt: "2026-07-01T00:00:00.000Z",
    });
  });
});
