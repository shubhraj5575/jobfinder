import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../../db/index.ts";
import { answerBank } from "../../db/schema.ts";
import type { Profile } from "../profile.ts";
import { MockProvider } from "../llm/index.ts";
import type { FormModel } from "./driver.ts";
import { mapApplicationForm, resolveUnresolvedWithLlm } from "./mapping.ts";

const profile: Profile = {
  summary: "Business analyst",
  targetRoles: [],
  targetArchetypes: [],
  skills: ["SQL"],
  experiences: [],
  education: [],
  preferences: {
    geo: ["Bengaluru", "Remote"],
    remoteOk: true,
    workAuth: "Authorized to work in India",
    salaryExpectation: "INR 30 LPA",
    noticePeriodDays: 30,
  },
};

const answers = [
  { id: 1, key: "full_name", label: "Full name", value: "Shubhraj Bhartiya", updatedAt: "t" },
  { id: 2, key: "email", label: "Email", value: "shubhraj@example.com", updatedAt: "t" },
  { id: 3, key: "phone", label: "Phone", value: "+91 99999 99999", updatedAt: "t" },
  { id: 4, key: "linkedin_url", label: "LinkedIn", value: "https://linkedin.com/in/shubhraj", updatedAt: "t" },
];

function form(fields: FormModel["fields"]): FormModel {
  return { url: "https://jobs.example.com", fields };
}

let bundle: DbBundle;
beforeEach(async () => {
  bundle = await createDb(":memory:");
});

describe("mapApplicationForm", () => {
  it("maps standard Greenhouse fields and resume upload", () => {
    const result = mapApplicationForm(
      form([
        { selector: "#name", label: "Full name", type: "text", required: true },
        { selector: "#email", label: "Email", type: "text", required: true },
        { selector: "#resume", label: "Resume", type: "file", required: true },
      ]),
      profile,
      answers,
      { resumeFilePath: "/tmp/resume.pdf" }
    );
    expect(result.unresolved).toHaveLength(0);
    expect(result.fillPlan.values).toContainEqual({ selector: "#name", value: "Shubhraj Bhartiya" });
    expect(result.fillPlan.uploads).toEqual([{ selector: "#resume", filePath: "/tmp/resume.pdf" }]);
  });

  it("maps Lever contact fields and profile-derived preferences", () => {
    const result = mapApplicationForm(
      form([
        { selector: "#phone", label: "Phone", type: "text", required: true },
        { selector: "#auth", label: "Work authorization", type: "text", required: true },
        { selector: "#salary", label: "Expected salary", type: "text", required: true },
      ]),
      profile,
      answers
    );
    expect(result.unresolved).toHaveLength(0);
    expect(result.fillPlan.values).toContainEqual({ selector: "#auth", value: "Authorized to work in India" });
    expect(result.fillPlan.values).toContainEqual({ selector: "#salary", value: "INR 30 LPA" });
  });

  it("leaves unmapped required Ashby questions unresolved", () => {
    const result = mapApplicationForm(
      form([{ selector: "#why", label: "Why do you want to join us?", type: "textarea", required: true }]),
      profile,
      answers
    );
    expect(result.unresolved).toEqual([
      {
        selector: "#why",
        label: "Why do you want to join us?",
        type: "textarea",
        required: true,
        reason: "no answer-bank match",
      },
    ]);
  });

  it("drafts unresolved answers with the LLM and persists accepted answers", async () => {
    const provider = new MockProvider(
      JSON.stringify({
        answers: [
          {
            selector: "#why",
            value: "I can apply analytics experience to improve product decisions.",
            key: "why_join",
            label: "Why join",
          },
        ],
      })
    );
    const drafts = await resolveUnresolvedWithLlm(
      bundle.db,
      [{ selector: "#why", label: "Why join?", type: "textarea", required: true, reason: "missing" }],
      profile,
      answers,
      { provider }
    );

    expect(drafts).toEqual([
      { selector: "#why", value: "I can apply analytics experience to improve product decisions." },
    ]);
    const saved = await bundle.db.select().from(answerBank).all();
    expect(saved[0]).toMatchObject({ key: "why_join", label: "Why join" });
  });
});
