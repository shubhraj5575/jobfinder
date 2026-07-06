import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import type { DbBundle, DbHandle } from "../../db/index.ts";
import {
  applications,
  applyAttempts,
  type ApplyAttempt,
  type ApplyAttemptStatus,
} from "../../db/schema.ts";
import { listAnswers } from "../answerBank.ts";
import { createEvent, recordStatusChange } from "../applicationEvents.ts";
import { exportTailoredDoc } from "../export/index.ts";
import { getProfile } from "../profile.ts";
import type { FormDriver, FormModel } from "./driver.ts";
import { mapApplicationForm } from "./mapping.ts";
import type { AtsType } from "./detect.ts";

export interface ApplyWorkerResult {
  processed: number;
  submitted: number;
  needsReview: number;
  needsHuman: number;
  failed: number;
}

export interface ApplyWorkerOpts {
  driverFactory: (attempt: ApplyAttempt) => FormDriver;
  max?: number;
  autoSubmit?: boolean;
  now?: () => string;
  screenshotDir?: string;
}

function maxPerRun(): number {
  const n = Number(process.env.APPLY_MAX_PER_RUN);
  return Number.isFinite(n) && n > 0 ? n : 3;
}

function screenshotDir(): string {
  return process.env.APPLY_SCREENSHOT_DIR || join(process.cwd(), "data", "screenshots");
}

async function updateAttempt(
  db: DbHandle,
  id: number,
  status: ApplyAttemptStatus,
  patch: Partial<typeof applyAttempts.$inferInsert> = {}
) {
  const now = new Date().toISOString();
  return db
    .update(applyAttempts)
    .set({ ...patch, status, updatedAt: now })
    .where(eq(applyAttempts.id, id))
    .returning()
    .get();
}

export async function createApplyAttempt(
  db: DbHandle,
  input: { applicationId: number; atsType: AtsType; applyUrl: string }
): Promise<ApplyAttempt> {
  const now = new Date().toISOString();
  return db
    .insert(applyAttempts)
    .values({
      applicationId: input.applicationId,
      atsType: input.atsType,
      applyUrl: input.applyUrl,
      status: "queued",
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
}

async function resumePathFor(bundle: DbBundle, app: typeof applications.$inferSelect): Promise<string | null> {
  if (app.tailoredDocId) {
    return (await exportTailoredDoc(bundle, app.tailoredDocId, "resume-pdf")).filePath;
  }
  return process.env.RESUME_PDF_PATH || null;
}

async function buildPlan(
  bundle: DbBundle,
  app: typeof applications.$inferSelect,
  form: FormModel,
  resumeFilePath?: string | null
) {
  const profile = await getProfile(bundle.db);
  if (!profile) throw new Error("No resume profile saved");
  const answers = await listAnswers(bundle.db);
  return mapApplicationForm(form, profile.profile, answers, { resumeFilePath });
}

async function prepareAttempt(
  bundle: DbBundle,
  attempt: ApplyAttempt,
  driver: FormDriver,
  opts: ApplyWorkerOpts
): Promise<"needs_review" | "needs_human"> {
  const app = await bundle.db
    .select()
    .from(applications)
    .where(eq(applications.id, attempt.applicationId))
    .get();
  if (!app) throw new Error("Application not found");

  await updateAttempt(bundle.db, attempt.id, "filling");
  await driver.open(attempt.applyUrl);
  try {
    const form = await driver.readForm();
    if (await driver.detectCaptcha()) {
      await updateAttempt(bundle.db, attempt.id, "needs_human", {
        formSnapshot: form as unknown as Record<string, unknown>,
        error: "CAPTCHA detected",
      });
      return "needs_human";
    }
    const mapped = await buildPlan(bundle, app, form);
    await driver.fill(mapped.fillPlan);
    const dir = opts.screenshotDir ?? screenshotDir();
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `apply-attempt-${attempt.id}.png`);
    await driver.screenshot(path);
    const status = mapped.unresolved.some((f) => f.required) ? "needs_human" : "needs_review";
    await updateAttempt(bundle.db, attempt.id, status, {
      formSnapshot: form as unknown as Record<string, unknown>,
      answersUsed: mapped.fillPlan as unknown as Record<string, unknown>,
      screenshotPath: path,
      error: status === "needs_human" ? "Required fields are unresolved" : null,
    });
    return status;
  } finally {
    await driver.close();
  }
}

async function submitAttempt(
  bundle: DbBundle,
  attempt: ApplyAttempt,
  driver: FormDriver,
  opts: ApplyWorkerOpts
): Promise<"submitted" | "needs_human"> {
  const app = await bundle.db
    .select()
    .from(applications)
    .where(eq(applications.id, attempt.applicationId))
    .get();
  if (!app) throw new Error("Application not found");

  await updateAttempt(bundle.db, attempt.id, "submitting");
  await driver.open(attempt.applyUrl);
  try {
    const form = (attempt.formSnapshot as FormModel | null) ?? (await driver.readForm());
    if (await driver.detectCaptcha()) {
      await updateAttempt(bundle.db, attempt.id, "needs_human", { error: "CAPTCHA detected" });
      return "needs_human";
    }
    const resumeFilePath = await resumePathFor(bundle, app);
    const mapped = await buildPlan(bundle, app, form, resumeFilePath);
    if (mapped.unresolved.some((f) => f.required)) {
      await updateAttempt(bundle.db, attempt.id, "needs_human", { error: "Required fields are unresolved" });
      return "needs_human";
    }
    await driver.fill(mapped.fillPlan);
    await driver.submit();
    const now = opts.now?.() ?? new Date().toISOString();
    await updateAttempt(bundle.db, attempt.id, "submitted", {
      submittedAt: now,
      answersUsed: mapped.fillPlan as unknown as Record<string, unknown>,
    });
    await recordStatusChange(bundle.db, app.id, "Applied", { source: "worker", at: now });
    await createEvent(bundle.db, {
      applicationId: app.id,
      kind: "follow_up",
      title: "Follow up",
      at: new Date(new Date(now).getTime() + 7 * 24 * 60 * 60_000).toISOString(),
      source: "worker",
    });
    return "submitted";
  } finally {
    await driver.close();
  }
}

export async function drainApplyAttempts(
  bundle: DbBundle,
  opts: ApplyWorkerOpts
): Promise<ApplyWorkerResult> {
  const result: ApplyWorkerResult = {
    processed: 0,
    submitted: 0,
    needsReview: 0,
    needsHuman: 0,
    failed: 0,
  };
  const attempts = await bundle.db
    .select()
    .from(applyAttempts)
    .where(inArray(applyAttempts.status, ["queued", "approved"]))
    .limit(opts.max ?? maxPerRun())
    .all();

  for (const attempt of attempts) {
    result.processed++;
    const driver = opts.driverFactory(attempt);
    try {
      if (attempt.status === "queued") {
        const status = await prepareAttempt(bundle, attempt, driver, opts);
        if (status === "needs_review") result.needsReview++;
        else result.needsHuman++;
      } else {
        const status = await submitAttempt(bundle, attempt, driver, opts);
        if (status === "submitted") result.submitted++;
        else result.needsHuman++;
      }
    } catch (e) {
      result.failed++;
      await updateAttempt(bundle.db, attempt.id, "failed", {
        error: e instanceof Error ? e.message : String(e),
      });
      await driver.close().catch(() => {});
    }
  }
  return result;
}
