import { desc, eq } from "drizzle-orm";
import type { DbHandle } from "../../db/index.ts";
import { applications, jobs } from "../../db/schema.ts";
import { normalizeText } from "../../connectors/normalize.ts";

export const ATS_SENDER_DOMAINS = [
  "greenhouse.io",
  "greenhouse-mail.io",
  "lever.co",
  "hire.lever.co",
  "ashbyhq.com",
] as const;

export interface EmailMatchInput {
  fromAddress: string;
  subject: string;
  bodyText: string;
  receivedAt: string;
}

export interface EmailMatch {
  applicationId: number | null;
  confidence: number;
  ambiguous: boolean;
  reason: string;
}

function domainOf(address: string): string {
  const email = address.match(/@([^>\s]+)/)?.[1] ?? address;
  return email.toLowerCase().replace(/^.*@/, "").replace(/[>\s].*$/, "");
}

export function isAtsSender(address: string): boolean {
  const domain = domainOf(address);
  return ATS_SENDER_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

function tokenSet(s: string): Set<string> {
  return new Set(normalizeText(s).split(" ").filter((t) => t.length > 1));
}

function companyScore(company: string, text: string): number {
  const normalizedCompany = normalizeText(company);
  const normalizedText = normalizeText(text);
  if (!normalizedCompany || !normalizedText) return 0;
  if (` ${normalizedText} `.includes(` ${normalizedCompany} `)) return 0.82;

  const companyTokens = tokenSet(company);
  const textTokens = tokenSet(text);
  if (!companyTokens.size) return 0;
  let overlap = 0;
  for (const token of companyTokens) if (textTokens.has(token)) overlap++;
  return (overlap / companyTokens.size) * 0.72;
}

function recencyBoost(appUpdatedAt: string, receivedAt: string): number {
  const received = new Date(receivedAt).getTime();
  const updated = new Date(appUpdatedAt).getTime();
  if (Number.isNaN(received) || Number.isNaN(updated)) return 0;
  const days = Math.max(0, (received - updated) / (24 * 60 * 60 * 1000));
  return Math.max(0, 0.12 - days * 0.01);
}

export async function matchEmailToApplication(
  db: DbHandle,
  input: EmailMatchInput
): Promise<EmailMatch> {
  const rows = await db
    .select()
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .orderBy(desc(applications.updatedAt))
    .all();
  const haystack = [input.fromAddress, input.subject, input.bodyText].join("\n");
  const atsBoost = isAtsSender(input.fromAddress) ? 0.08 : 0;
  const scored = rows
    .map((r) => {
      const score = Math.min(
        0.99,
        companyScore(r.jobs.company, haystack) + atsBoost + recencyBoost(r.applications.updatedAt, input.receivedAt)
      );
      const title = normalizeText(r.jobs.title);
      const titleMatches = title && ` ${normalizeText(haystack)} `.includes(` ${title} `);
      return { applicationId: r.applications.id, score, company: r.jobs.company, titleMatches };
    })
    .filter((r) => r.score >= 0.55)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return { applicationId: null, confidence: 0, ambiguous: false, reason: "no company match" };
  }
  const exactRoles = scored.filter((candidate) => candidate.titleMatches);
  const [top, second] = exactRoles.length ? exactRoles : scored;
  if (second && top.score - second.score < 0.15) {
    return {
      applicationId: null,
      confidence: top.score,
      ambiguous: true,
      reason: `ambiguous between ${top.company} and ${second.company}`,
    };
  }
  return {
    applicationId: top.applicationId,
    confidence: top.score,
    ambiguous: false,
    reason: `matched ${top.company}`,
  };
}
