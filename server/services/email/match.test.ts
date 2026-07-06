import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../../db/index.ts";
import { applications, jobs } from "../../db/schema.ts";
import { isAtsSender, matchEmailToApplication } from "./match.ts";

const NOW = "2026-07-01T00:00:00.000Z";

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

async function seed(company: string) {
  const job = await bundle.db
    .insert(jobs)
    .values({
      source: "test",
      sourceId: company,
      title: "Analyst",
      company,
      url: `https://example.com/${company}`,
      fetchedAt: NOW,
      dedupKey: company,
    })
    .returning()
    .get();
  return bundle.db
    .insert(applications)
    .values({ jobId: job.id, status: "Saved", createdAt: NOW, updatedAt: NOW })
    .returning()
    .get();
}

describe("email matching", () => {
  it("recognizes ATS sender domains", () => {
    expect(isAtsSender("updates@greenhouse-mail.io")).toBe(true);
    expect(isAtsSender("notifications@hire.lever.co")).toBe(true);
    expect(isAtsSender("person@gmail.com")).toBe(false);
  });

  it("matches a tracked application by company mention", async () => {
    const app = await seed("Acme");
    await seed("Globex");

    const match = await matchEmailToApplication(bundle.db, {
      fromAddress: "no-reply@greenhouse.io",
      subject: "Acme application",
      bodyText: "Thanks for applying to Acme.",
      receivedAt: "2026-07-02T00:00:00.000Z",
    });

    expect(match.applicationId).toBe(app.id);
    expect(match.ambiguous).toBe(false);
  });

  it("marks close company matches as ambiguous", async () => {
    await seed("Acme Corp");
    await seed("Acme Labs");

    const match = await matchEmailToApplication(bundle.db, {
      fromAddress: "no-reply@greenhouse.io",
      subject: "Acme application",
      bodyText: "Thanks from Acme.",
      receivedAt: "2026-07-02T00:00:00.000Z",
    });

    expect(match.applicationId).toBeNull();
    expect(match.ambiguous).toBe(true);
  });
});
