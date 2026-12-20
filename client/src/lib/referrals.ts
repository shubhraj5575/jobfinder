import type { ApplicationWithJob } from "../types";

export type ReferralStatus = "To contact" | "Invitation sent" | "Connected" | "Referral requested" | "Referred" | "Declined";
export type Channel = "LinkedIn" | "Email" | "Other";
export type ReferralFilter = "All" | "Sent" | "Accepted" | "Requested" | "Referred";
export interface Referral {
  id: number; applicationId: number; contactName: string; profileUrl: string; channel: Channel;
  contactEmail: string; sentMessage: string; cvName: string; cvUrl: string; referralAsked: boolean;
  status: ReferralStatus; requestedAt: string | null; followUpAt: string | null; notes: string;
}
export const emptyReferral: Referral = { id: 0, applicationId: 0, contactName: "", profileUrl: "", channel: "LinkedIn", contactEmail: "", sentMessage: "", cvName: "", cvUrl: "", referralAsked: false, status: "To contact", requestedAt: null, followUpAt: null, notes: "" };
export const statuses: ReferralStatus[] = ["To contact", "Invitation sent", "Connected", "Referral requested", "Referred", "Declined"];

export function matchesFilter(r: Referral, filter: ReferralFilter): boolean {
  if (filter === "All") return true;
  if (filter === "Sent") return r.status === "Invitation sent";
  if (filter === "Accepted") return r.status === "Connected";
  if (filter === "Requested") return r.status !== "Referred" && (r.referralAsked || r.status === "Referral requested");
  return r.status === "Referred";
}

const sentNotes: Record<string, string> = {
  "Jatin Bagoria": "Hi Jatin, fellow DTU alum here. I've applied for WebBee's Associate Product Owner role. Would you consider a referral? I'd be glad to share my CV. Thanks! – Shubhraj",
  "Vinay Sharma": "Hi Vinay, fellow DTU alum here. I've applied for ShareChat's Associate Product Manager role. Would you consider a referral? I'd be glad to share my CV. Thanks! – Shubhraj",
};
export function legacyReferrals(applications: ApplicationWithJob[]): Referral[] {
  return applications.flatMap((a) => {
    const m = a.notes?.match(/(\d{1,2}) Dec (\d{4}): Sent a LinkedIn connection invitation with a referral request to DTU alumnus ([^(]+)\s*\((https:\/\/www\.linkedin\.com\/in\/[^)]+)\)/i);
    if (!m) return [];
    const name = m[3].trim();
    return [{ ...emptyReferral, id: -a.id, applicationId: a.id, contactName: name, profileUrl: m[4], status: "Invitation sent" as const, referralAsked: true, requestedAt: `${m[2]}-12-${m[1].padStart(2, "0")}`, sentMessage: sentNotes[name] ?? "", notes: "Invitation pending; CV not attached." }];
  });
}

export function composeText(r: Referral, app?: ApplicationWithJob): string {
  return `Hi ${r.contactName.split(" ")[0]}, I have applied for the ${app?.job.title ?? "role"} at ${app?.job.company ?? "your company"}. If you’re comfortable referring me, I’d be grateful. I can share my CV and any details. Thank you!`;
}
