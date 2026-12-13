import { z } from "zod";
import { eq } from "drizzle-orm";
import type { DbHandle } from "../db/index.ts";
import { resumeProfile } from "../db/schema.ts";

// Mirrored in client/src/types.ts — keep both lists in sync.
export const ARCHETYPES = [
  "ai_pm",
  "pm_apm",
  "ai_engineer",
  "business_data_analyst",
  "strategy_consulting",
  "bizops_operations",
] as const;

const Experience = z.object({
  company: z.string().default(""),
  title: z.string().default(""),
  period: z.string().optional(),
  achievements: z.array(z.string()).default([]),
});

const Education = z.object({
  school: z.string().default(""),
  degree: z.string().optional(),
  period: z.string().optional(),
});

const Preferences = z.object({
  geo: z.array(z.string()).default(["India", "Remote"]),
  remoteOk: z.boolean().default(true),
  salaryExpectation: z.string().optional(),
  workAuth: z.string().optional(),
  noticePeriodDays: z.number().optional(),
});

/** The resume profile that drives match-scoring + tailoring. Lenient on input. */
export const ProfileSchema = z.object({
  summary: z.string().default(""),
  resumeText: z.string().max(30000).optional(),
  targetRoles: z.array(z.string()).default([]),
  targetArchetypes: z.array(z.enum(ARCHETYPES)).default([]),
  skills: z.array(z.string()).default([]),
  experiences: z.array(Experience).default([]),
  education: z.array(Education).default([]),
  preferences: Preferences.default({ geo: ["India", "Remote"], remoteOk: true }),
});

export type Profile = z.infer<typeof ProfileSchema>;

export interface ProfileRow {
  profile: Profile;
  filePath: string | null;
  updatedAt: string;
}

/** The bundled, already-parsed resume — used as the default `file_path`. */
const DEFAULT_RESUME_PATH = "BA final v2-2 (1).pdf";

/** Read the single resume profile row, parsed; null if none saved yet. */
export async function getProfile(db: DbHandle): Promise<ProfileRow | null> {
  const row = await db.select().from(resumeProfile).limit(1).get();
  if (!row || row.profile == null) return null;
  return {
    profile: ProfileSchema.parse(row.profile),
    filePath: row.filePath ?? null,
    updatedAt: row.updatedAt,
  };
}

/** Validate + upsert the single resume profile row. Throws ZodError on bad input. */
export async function saveProfile(
  db: DbHandle,
  input: unknown,
  filePath?: string
): Promise<ProfileRow> {
  const profile = ProfileSchema.parse(input);
  const now = new Date().toISOString();
  const existing = await db.select().from(resumeProfile).limit(1).get();
  const path = filePath ?? existing?.filePath ?? DEFAULT_RESUME_PATH;
  if (existing) {
    await db.update(resumeProfile)
      .set({ profile, filePath: path, updatedAt: now })
      .where(eq(resumeProfile.id, existing.id))
      .run();
  } else {
    await db.insert(resumeProfile)
      .values({ profile, filePath: path, createdAt: now, updatedAt: now })
      .run();
  }
  return { profile, filePath: path, updatedAt: now };
}
