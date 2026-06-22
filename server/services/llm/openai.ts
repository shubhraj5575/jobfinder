import type { CompleteOpts, LlmProvider } from "./types.ts";
import { postJson } from "./http.ts";

/** OpenAI Chat Completions adapter. Set OPENAI_MODEL to override the default. */
export function openaiProvider(): LlmProvider {
  const apiKey = process.env.OPENAI_API_KEY ?? "";
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  return {
    name: "openai",
    model,
    isConfigured: () => Boolean(apiKey),
    async complete(prompt, opts: CompleteOpts = {}) {
      const data = await postJson("https://api.openai.com/v1/chat/completions", {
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
      if (!text) throw new Error("openai: empty response");
      return text;
    },
  };
}
