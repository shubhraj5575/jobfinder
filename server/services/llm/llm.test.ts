import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getProvider, PREFERENCE_ORDER } from "./index.ts";
import { MockProvider } from "./mock.ts";

const KEYS = [
  "LLM_PROVIDER",
  "GEMINI_API_KEY",
  "CLAUDE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
];

let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = {};
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("getProvider selection + gating", () => {
  it("returns null when no provider key is configured", () => {
    expect(getProvider()).toBeNull();
  });

  it("returns Gemini when only GEMINI_API_KEY is set", () => {
    process.env.GEMINI_API_KEY = "x";
    expect(getProvider()?.name).toBe("gemini");
  });

  it("prefers Gemini over the others in the default order", () => {
    process.env.GEMINI_API_KEY = "x";
    process.env.OPENAI_API_KEY = "y";
    expect(getProvider()?.name).toBe("gemini");
    expect(PREFERENCE_ORDER[0]).toBe("gemini");
  });

  it("falls through the preference order when earlier providers are unconfigured", () => {
    process.env.OPENAI_API_KEY = "y";
    expect(getProvider()?.name).toBe("openai");
  });

  it("honors an explicit LLM_PROVIDER override", () => {
    process.env.GEMINI_API_KEY = "x";
    process.env.OPENAI_API_KEY = "y";
    process.env.LLM_PROVIDER = "openai";
    expect(getProvider()?.name).toBe("openai");
  });

  it("returns null when LLM_PROVIDER names an unconfigured provider", () => {
    process.env.LLM_PROVIDER = "openai"; // no key
    expect(getProvider()).toBeNull();
  });

  it("each adapter exposes a non-empty model id", () => {
    process.env.GEMINI_API_KEY = "x";
    const p = getProvider()!;
    expect(typeof p.model).toBe("string");
    expect(p.model.length).toBeGreaterThan(0);
  });
});

describe("MockProvider", () => {
  it("is always configured", () => {
    expect(new MockProvider().isConfigured()).toBe(true);
  });

  it("returns the canned response and counts calls", async () => {
    const mock = new MockProvider("hello");
    expect(await mock.complete("anything")).toBe("hello");
    expect(mock.calls).toBe(1);
  });

  it("can be driven by a responder function (sees the prompt)", async () => {
    const mock = new MockProvider((prompt) => `echo:${prompt}`);
    expect(await mock.complete("ping")).toBe("echo:ping");
  });
});
