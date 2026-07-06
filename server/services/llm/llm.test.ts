import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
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

describe("gemini embed adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Stub global fetch (postJson's only dependency) with a canned JSON body,
   *  capturing each request's URL + parsed body for shape assertions. */
  function stubFetch(responseBody: unknown) {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", async (url: unknown, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    return calls;
  }

  function geminiWithKey() {
    process.env.GEMINI_API_KEY = "test-key";
    return getProvider()!;
  }

  it("POSTs one batchEmbedContents request per text and returns vectors in order", async () => {
    const calls = stubFetch({
      embeddings: [{ values: [1, 2, 3] }, { values: [4, 5, 6] }],
    });
    const p = geminiWithKey();
    const vectors = await p.embed!(["first text", "second text"]);
    expect(vectors).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
    expect(calls).toHaveLength(1);
    // Embedding endpoint/model — NOT the chat model.
    expect(calls[0].url).toContain("models/text-embedding-004:batchEmbedContents");
    expect(calls[0].url).toContain("key=test-key");
    expect(calls[0].url).not.toContain("generateContent");
    expect(calls[0].body.requests).toHaveLength(2);
    expect(calls[0].body.requests[0]).toEqual({
      model: "models/text-embedding-004",
      content: { parts: [{ text: "first text" }] },
    });
  });

  it("throws on embedding count mismatch", async () => {
    stubFetch({ embeddings: [{ values: [1, 2] }] }); // one vector for two texts
    const p = geminiWithKey();
    await expect(p.embed!(["a", "b"])).rejects.toThrow(/count mismatch/);
  });

  it("throws when a vector has missing or empty values", async () => {
    stubFetch({ embeddings: [{ values: [1, 2] }, { values: [] }] });
    const p = geminiWithKey();
    await expect(p.embed!(["a", "b"])).rejects.toThrow(/empty embedding values/);

    stubFetch({ embeddings: [{}, { values: [1, 2] }] }); // values missing entirely
    await expect(p.embed!(["a", "b"])).rejects.toThrow(/empty embedding values/);
  });

  it("embed is absent on non-Gemini providers", () => {
    process.env.OPENAI_API_KEY = "x";
    process.env.LLM_PROVIDER = "openai";
    expect(getProvider()!.embed).toBeUndefined();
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
