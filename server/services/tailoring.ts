import { eq, desc } from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import { jobs, applications, tailoredDocs, jobMatches, type TailoredDoc } from "../db/schema.ts";
import { getProvider, type LlmProvider } from "./llm/index.ts";
import { getProfile } from "./profile.ts";

const MAX_TOKENS = Number(process.env.TAILOR_MAX_TOKENS) > 0
  ? Number(process.env.TAILOR_MAX_TOKENS)
  : 4096;

function truncate(s: string | null | undefined, n: number): string {
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function parseDocs(text: string): { resume: string; coverLetter: string } {
  let raw = text.trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  else {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  }
  const obj = JSON.parse(raw);
  return {
    resume: typeof obj.resume === "string" ? obj.resume : "",
    coverLetter: typeof obj.coverLetter === "string" ? obj.coverLetter : "",
  };
}

function buildPrompt(
  job: { title: string; company: string; location: string | null; description: string | null },
  profile: unknown
): string {
  return [
    "You are an expert resume writer. Tailor the CANDIDATE to the JOB.",
    "Mirror the job's real ATS keywords; never invent experience the candidate lacks.",
    "Pick the single strongest 'angle' (the candidate's most relevant story for THIS job) and lead with it.",
    "Return ONLY compact JSON: {\"resume\": <markdown>, \"coverLetter\": <markdown>}.",
    "The resume is a full tailored resume in markdown. The cover letter is 3 short paragraphs.",
    "",
    "CANDIDATE PROFILE (JSON):",
    truncate(JSON.stringify(profile), 6000),
    "",
    "JOB:",
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    `Location: ${job.location ?? "unspecified"}`,
    `Description: ${truncate(job.description, 6000)}`,
  ].join("\n");
}

export interface TailorOpts {
  provider?: LlmProvider | null;
}

/**
 * Generate a tailored resume + cover letter for one job (explicit Tailor button
 * only — never during refresh/scoring). Inserts a new tailored_docs row
 * (latest-wins), snapshots the cached match score, and links the tracked
 * application if one exists. No-ops (null) without job/profile/provider.
 *
 * The system NEVER logs into a job site or submits — this only produces text the
 * user copies into the real application themselves.
 */
export async function tailorJob(
  db: DbHandle,
  jobId: number,
  opts: TailorOpts = {}
): Promise<TailoredDoc | null> {
  const provider = opts.provider !== undefined ? opts.provider : getProvider();
  if (!provider) return null;

  const job = await db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  if (!job) return null;

  const profileRow = await getProfile(db);
  if (!profileRow) return null;

  const text = await provider.complete(buildPrompt(job, profileRow.profile), {
    responseJson: true,
    maxTokens: MAX_TOKENS,
  });
  const { resume, coverLetter } = parseDocs(text);

  const match = await db.select().from(jobMatches).where(eq(jobMatches.jobId, jobId)).get();
  const now = new Date().toISOString();

  const doc = await db
    .insert(tailoredDocs)
    .values({
      jobId,
      resumeMarkdown: resume,
      coverLetterMarkdown: coverLetter,
      matchScore: match?.matchScore ?? null,
      createdAt: now,
    })
    .returning()
    .get();

  // Link the tracked application (if any) to this latest doc.
  const app = await db.select().from(applications).where(eq(applications.jobId, jobId)).get();
  if (app) {
    await db.update(applications)
      .set({ tailoredDocId: doc.id, updatedAt: now })
      .where(eq(applications.jobId, jobId))
      .run();
  }

  return doc;
}

/** Latest tailored doc for a job (no LLM). */
export async function getLatestTailored(
  db: DbHandle,
  jobId: number
): Promise<TailoredDoc | null> {
  return (
    (await db
      .select()
      .from(tailoredDocs)
      .where(eq(tailoredDocs.jobId, jobId))
      .orderBy(desc(tailoredDocs.id))
      .limit(1)
      .get()) ?? null
  );
}
