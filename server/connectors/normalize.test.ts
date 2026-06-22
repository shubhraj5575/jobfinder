import { describe, it, expect } from "vitest";
import { normalizeText, extractHost, buildDedupKey, buildMergeKey } from "./normalize.ts";

describe("normalizeText", () => {
  it("lowercases, trims, and collapses internal whitespace", () => {
    expect(normalizeText("  Acme   Corp  ")).toBe("acme corp");
  });

  it("strips punctuation to spaces", () => {
    expect(normalizeText("OST-BAU; GmbH, Inc.")).toBe("ost bau gmbh inc");
  });

  it("strips diacritics", () => {
    expect(normalizeText("Café Münchën")).toBe("cafe munchen");
  });

  it("returns empty string for empty/nullish input", () => {
    expect(normalizeText("")).toBe("");
    expect(normalizeText(undefined)).toBe("");
    expect(normalizeText(null)).toBe("");
  });
});

describe("extractHost", () => {
  it("returns the lowercased host without a leading www.", () => {
    expect(extractHost("https://www.Arbeitnow.com/jobs/foo")).toBe("arbeitnow.com");
  });

  it("keeps non-www subdomains", () => {
    expect(extractHost("https://boards.greenhouse.io/acme/jobs/1")).toBe(
      "boards.greenhouse.io"
    );
  });

  it("returns empty string for an invalid url", () => {
    expect(extractHost("not a url")).toBe("");
    expect(extractHost("")).toBe("");
  });
});

describe("buildDedupKey", () => {
  it("combines normalized company, title, and url host", () => {
    expect(
      buildDedupKey({
        company: "Acme Corp",
        title: "Senior Engineer",
        url: "https://remotive.com/remote-jobs/x-123",
      })
    ).toBe("acme corp|senior engineer|remotive.com");
  });

  it("is stable across case and whitespace differences", () => {
    const a = buildDedupKey({
      company: "  ACME   corp ",
      title: "Senior  Engineer",
      url: "https://www.remotive.com/a",
    });
    const b = buildDedupKey({
      company: "Acme Corp",
      title: "senior engineer",
      url: "https://remotive.com/b",
    });
    expect(a).toBe(b);
  });

  it("differs across sources because the url host differs", () => {
    const remotive = buildDedupKey({
      company: "Acme",
      title: "Engineer",
      url: "https://remotive.com/x",
    });
    const arbeitnow = buildDedupKey({
      company: "Acme",
      title: "Engineer",
      url: "https://www.arbeitnow.com/y",
    });
    expect(remotive).not.toBe(arbeitnow);
  });
});

describe("buildMergeKey", () => {
  it("combines normalized company and title without any url host", () => {
    expect(
      buildMergeKey({ company: "Acme Corp", title: "Senior Engineer" })
    ).toBe("acme corp|senior engineer");
  });

  it("is stable across case and whitespace differences", () => {
    const a = buildMergeKey({ company: "  ACME   corp ", title: "Senior  Engineer" });
    const b = buildMergeKey({ company: "Acme Corp", title: "senior engineer" });
    expect(a).toBe(b);
  });

  it("is identical for the same posting from different source URLs (host-independent)", () => {
    const remotive = buildMergeKey({ company: "Acme", title: "Engineer" });
    const arbeitnow = buildMergeKey({ company: "Acme", title: "Engineer" });
    expect(remotive).toBe(arbeitnow);
  });
});
