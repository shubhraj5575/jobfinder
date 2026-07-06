import { describe, it, expect } from "vitest";
import { screenJob } from "./eligibility.ts";

const base = { title: "Business Analyst", location: "Remote", description: "Analyze data." };

describe("screenJob — hard blockers", () => {
  it("blocks US-citizenship requirements", () => {
    for (const d of [
      "Applicants must be a U.S. citizen to be considered.",
      "US citizens only. No exceptions.",
      "US citizenship required for this federal contract.",
    ]) {
      const r = screenJob({ ...base, description: d });
      expect(r.status).toBe("blocked");
      expect(r.reasons.join(" ")).toMatch(/citizen/i);
    }
  });

  it("blocks security-clearance requirements", () => {
    const r = screenJob({ ...base, description: "Active TS/SCI security clearance required." });
    expect(r.status).toBe("blocked");
    expect(r.reasons.join(" ")).toMatch(/clearance/i);
  });

  it("blocks green-card-only and GC/USC listings", () => {
    expect(screenJob({ ...base, description: "Green card holders only." }).status).toBe("blocked");
    expect(screenJob({ ...base, description: "Open to GC/USC candidates." }).status).toBe("blocked");
  });

  it("blocks explicit no-sponsorship listings", () => {
    for (const d of [
      "We are unable to sponsor visas at this time.",
      "Sponsorship is not available for this role.",
      "Must be authorized to work in the United States without sponsorship.",
      "We cannot provide visa sponsorship.",
    ]) {
      expect(screenJob({ ...base, description: d }).status).toBe("blocked");
    }
  });

  it("blocks US work-authorization requirements", () => {
    const r = screenJob({ ...base, description: "You must be legally authorized to work in the US." });
    expect(r.status).toBe("blocked");
  });

  it("blocks senior titles for a fresher profile", () => {
    for (const t of [
      "Senior Business Analyst",
      "Sr. Data Analyst",
      "Staff Product Analyst",
      "Principal Analyst",
      "Lead Business Analyst",
      "Director of Analytics",
      "Head of Product",
      "VP Analytics",
    ]) {
      const r = screenJob({ ...base, title: t });
      expect(r.status, t).toBe("blocked");
      expect(r.reasons.join(" ")).toMatch(/senior|seniority/i);
    }
  });

  it("blocks Group Product Manager but not plain Product Manager", () => {
    const gpm = screenJob({ ...base, title: "Group Product Manager" });
    expect(gpm.status).toBe("blocked");
    expect(gpm.reasons.join(" ")).toMatch(/senior/i);

    const pm = screenJob({ ...base, title: "Product Manager" });
    expect(pm.status).toBe("pass");
  });

  it("phrase-scopes 'group': Group PM blocked, '… Group' org suffixes pass", () => {
    expect(screenJob({ ...base, title: "Group PM" }).status).toBe("blocked");
    expect(screenJob({ ...base, title: "Data Analyst, Payments Group" }).status).toBe("pass");
    expect(screenJob({ ...base, title: "Data Analyst - Adani Group" }).status).toBe("pass");
  });

  it("blocks jobs demanding 4+ years of experience", () => {
    for (const d of [
      "Minimum of 5 years of experience required.",
      "8+ years of relevant experience.",
      "at least 4 years experience in analytics",
      "Requires 6 yrs in a BA role.",
    ]) {
      expect(screenJob({ ...base, description: d }).status, d).toBe("blocked");
    }
  });
});

describe("screenJob — review (soft flags)", () => {
  it("flags US-located remote roles for review", () => {
    const r = screenJob({ ...base, location: "Remote — United States" });
    expect(r.status).toBe("review");
    const r2 = screenJob({ ...base, description: "This position is remote (US only)." });
    expect(r2.status).toBe("blocked"); // "US only" is explicit → blocked
  });

  it("flags 3-year minimums for review, not blocked", () => {
    const r = screenJob({ ...base, description: "Minimum 3 years of experience preferred." });
    expect(r.status).toBe("review");
  });
});

describe("screenJob — passes (false-positive guards)", () => {
  it("passes when sponsorship IS available", () => {
    const r = screenJob({ ...base, description: "Visa sponsorship available for the right candidate." });
    expect(r.status).toBe("pass");
  });

  it("passes fresher-friendly ranges and junior titles", () => {
    expect(screenJob({ ...base, description: "0-2 years of experience welcome." }).status).toBe("pass");
    expect(screenJob({ ...base, title: "Junior Business Analyst" }).status).toBe("pass");
    expect(screenJob({ ...base, title: "Lead Generation Analyst" }).status).toBe("pass");
  });

  it("passes India-authorization language and plain remote roles", () => {
    expect(
      screenJob({ ...base, description: "Must be authorized to work in India." }).status
    ).toBe("pass");
    expect(screenJob(base).status).toBe("pass");
  });

  it("handles null description/location", () => {
    expect(screenJob({ title: "Business Analyst", location: null, description: null }).status).toBe("pass");
  });
});
