import type { CompleteOpts, LlmProvider } from "./types.ts";
import { postJson } from "./http.ts";

/**
 * OpenRouter adapter (OpenAI-compatible). Useful for free community models —
 * set OPENROUTER_MODEL (e.g. "google/gemini-2.0-flash-exp:free").
 */
export function openrouterProvider(): LlmProvider {
  const apiKey = process.env.OPENROUTER_API_KEY ?? "";
  const model = process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini";
  return {
    name: "openrouter",
    model,
    isConfigured: () => Boolean(apiKey),
    async complete(prompt, opts: CompleteOpts = {}) {
      const data = await postJson("https://openrouter.ai/api/v1/chat/completions", {
        timeoutMs: opts.timeoutMs,
        headers: { authorization: `Bearer ${apiKey}` },
        body: {
          model,
          max_tokens: opts.maxTokens ?? 2048,
          temperature: opts.temperature ?? 0.2,
          messages: [{ role: "user", content: prompt }],
          ...(opts.responseJson ? { response_format: { type: "json_object" } } : {}),
        },
      });
      const text = data?.choices?.[0]?.message?.content ?? "";
      if (!text) throw new Error("openrouter: empty response");
      return text;
    },
  };
}
