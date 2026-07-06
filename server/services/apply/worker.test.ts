import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, type DbBundle } from "../../db/index.ts";
import { applications, applyAttempts, answerBank, jobs, resumeProfile } from "../../db/schema.ts";
import type { FillPlan, FormDriver, FormModel } from "./driver.ts";
import { createApplyAttempt, drainApplyAttempts } from "./worker.ts";

const NOW = "2026-07-01T00:00:00.000Z";

class FakeDriver implements FormDriver {
  opened: string[] = [];
  filled: FillPlan[] = [];
  screenshots: string[] = [];
  submitted = 0;
  closed = 0;
  constructor(private readonly form: FormModel, private readonly captcha = false) {}
  async open(url: string) { this.opened.push(url); }
  async readForm() { return this.form; }
  async fill(plan: FillPlan) { this.filled.push(plan); }
  async screenshot(path: string) { this.screenshots.push(path); }
  async uploadFile() {}
  async submit() { this.submitted++; }
  async detectCaptcha() { return this.captcha; }
  async close() { this.closed++; }
}

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

async function seedApp() {
  const job = await bundle.db
    .insert(jobs)
    .values({
      source: "test",
      sourceId: "1",
      title: "Analyst",
      company: "Acme",
      url: "https://boards.greenhouse.io/acme/jobs/1",
      fetchedAt: NOW,
      dedupKey: "apply-worker",
    })
    .returning()
    .get();
  const app = await bundle.db
    .insert(applications)
    .values({ jobId: job.id, status: "Saved", createdAt: NOW, updatedAt: NOW })
    .returning()
    .get();
  await bundle.db
    .insert(resumeProfile)
    .values({
      profile: {
        summary: "Analyst",
        targetRoles: [],
        targetArchetypes: [],
        skills: [],
        experiences: [],
        education: [],
        preferences: { geo: ["Remote"], remoteOk: true },
      },
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  await bundle.db
    .insert(answerBank)
    .values([
      { key: "full_name", label: "Full name", value: "Shubhraj Bhartiya", updatedAt: NOW },
      { key: "email", label: "Email", value: "shubhraj@example.com", updatedAt: NOW },
    ])
    .run();
  return app;
}

const basicForm: FormModel = {
  url: "https://boards.greenhouse.io/acme/jobs/1",
  fields: [
    { selector: "#name", label: "Full name", type: "text", required: true },
    { selector: "#email", label: "Email", type: "text", required: true },
  ],
};

describe("drainApplyAttempts", () => {
  it("fills and screenshots but never submits queued attempts in review mode", async () => {
    const app = await seedApp();
    const attempt = await createApplyAttempt(bundle.db, {
      applicationId: app.id,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/acme/jobs/1",
    });
    const driver = new FakeDriver(basicForm);

    const result = await drainApplyAttempts(bundle, {
      driverFactory: () => driver,
      screenshotDir: "/tmp/jobfinder-test-screens",
      now: () => NOW,
    });

    expect(result.needsReview).toBe(1);
    expect(driver.submitted).toBe(0);
    expect(driver.screenshots[0]).toContain(`apply-attempt-${attempt.id}.png`);
    const row = await bundle.db.select().from(applyAttempts).where(eq(applyAttempts.id, attempt.id)).get();
    expect(row?.status).toBe("needs_review");
    expect(row?.screenshotPath).toContain(`apply-attempt-${attempt.id}.png`);
  });

  it("marks captcha attempts as needs_human", async () => {
    const app = await seedApp();
    await createApplyAttempt(bundle.db, {
      applicationId: app.id,
      atsType: "greenhouse",
      applyUrl: "https://boards.greenhouse.io/acme/jobs/1",
    });
    const result = await drainApplyAttempts(bundle, {
      driverFactory: () => new FakeDriver(basicForm, true),
      now: () => NOW,
    });
    expect(result.needsHuman).toBe(1);
    expect((await bundle.db.select().from(applyAttempts).get())?.status).toBe("needs_human");
  });

  it("re-fills from the saved snapshot and submits approved attempts", async () => {
    const app = await seedApp();
    const now = new Date().toISOString();
    await bundle.db
      .insert(applyAttempts)
      .values({
        applicationId: app.id,
        atsType: "greenhouse",
        applyUrl: "https://boards.greenhouse.io/acme/jobs/1",
        status: "approved",
        formSnapshot: basicForm as unknown as Record<string, unknown>,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const driver = new FakeDriver({ ...basicForm, fields: [] });

    const result = await drainApplyAttempts(bundle, {
      driverFactory: () => driver,
      now: () => NOW,
    });

    expect(result.submitted).toBe(1);
    expect(driver.filled[0].values).toContainEqual({ selector: "#name", value: "Shubhraj Bhartiya" });
    expect(driver.submitted).toBe(1);
    const updated = await bundle.db.select().from(applications).where(eq(applications.id, app.id)).get();
    expect(updated?.status).toBe("Applied");
  });
});
