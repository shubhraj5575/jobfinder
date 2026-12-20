import { describe, expect, it } from "vitest";
import { emptyReferral, legacyReferrals, matchesFilter } from "../../client/src/lib/referrals";
import type { ApplicationWithJob } from "../../client/src/types";

describe("referral filters", () => {
  it("includes sent invitations that contain a referral request in both relevant views", () => {
    const row = { ...emptyReferral, status: "Invitation sent" as const, referralAsked: true };
    expect(matchesFilter(row, "Sent")).toBe(true);
    expect(matchesFilter(row, "Requested")).toBe(true);
    expect(matchesFilter(row, "Referred")).toBe(false);
  });
  it("separates accepted, requested and completed referrals", () => {
    expect(matchesFilter({ ...emptyReferral, status: "Connected" }, "Accepted")).toBe(true);
    expect(matchesFilter({ ...emptyReferral, status: "Referral requested" }, "Requested")).toBe(true);
    expect(matchesFilter({ ...emptyReferral, status: "Referred", referralAsked: true }, "Requested")).toBe(false);
    expect(matchesFilter({ ...emptyReferral, status: "Referred" }, "Referred")).toBe(true);
  });
  it("shows the recorded invitation text without claiming a CV was attached", () => {
    const application = { id: 156, notes: "20 Dec 2026: Sent a LinkedIn connection invitation with a referral request to DTU alumnus Jatin Bagoria (https://www.linkedin.com/in/jatin-bagoria/) for the role. Invitation pending; CV not attached." } as ApplicationWithJob;
    const [row] = legacyReferrals([application]);
    expect(row.sentMessage).toContain("Hi Jatin, fellow DTU alum here.");
    expect(row.cvName).toBe("");
    expect(row.referralAsked).toBe(true);
  });
});
