import { describe, it, expect } from "vitest";
import { MockProvider } from "../llm/index.ts";
import { classifyEmail } from "./classify.ts";

describe("classifyEmail", () => {
  it("uses rejection precedence over application-received wording", async () => {
    const res = await classifyEmail({
      subject: "Application update",
      bodyText:
        "We received many applications for this role. Unfortunately, you were not selected.",
    });
    expect(res.label).toBe("rejection");
    expect(res.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it("recognizes common rejection variants", async () => {
    await expect(
      classifyEmail({
        bodyText: "Unfortunately we are unable to proceed with your application at this time.",
      })
    ).resolves.toMatchObject({ label: "rejection" });
  });

  it("recognizes offers", async () => {
    await expect(
      classifyEmail({ subject: "Offer letter", bodyText: "Congratulations, please review the offer." })
    ).resolves.toMatchObject({ label: "offer" });
  });

  it("recognizes interview scheduling and reschedules", async () => {
    await expect(
      classifyEmail({ bodyText: "Can you reschedule your interview via Calendly?" })
    ).resolves.toMatchObject({ label: "interview" });
  });

  it("recognizes application confirmations", async () => {
    await expect(
      classifyEmail({ bodyText: "Thank you for applying. We received your application." })
    ).resolves.toMatchObject({ label: "applied_confirmation" });
  });

  it("leaves recruiter spam as other without an LLM", async () => {
    const res = await classifyEmail({
      subject: "Exciting opportunity",
      bodyText: "I came across your profile and wanted to discuss a role.",
    });
    expect(res).toEqual({ label: "other", confidence: 0.45 });
  });

  it("falls back to the LLM when regex confidence is low", async () => {
    const provider = new MockProvider(
      JSON.stringify({ label: "interview", confidence: 0.82 })
    );
    const res = await classifyEmail(
      { subject: "Next steps", bodyText: "Let's discuss the process." },
      { provider }
    );
    expect(res).toEqual({ label: "interview", confidence: 0.82 });
    expect(provider.calls).toBe(1);
  });
});
