import type { CompleteOpts, LlmProvider } from "./types.ts";
import { postJson } from "./http.ts";

/**
 * Google Gemini adapter (free-tier default). Set GEMINI_MODEL to override the
 * model if the default id isn't available on your key's tier.
 */
export function geminiProvider(): LlmProvider {
  const apiKey = process.env.GEMINI_API_KEY ?? "";
  const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
  return {
    name: "gemini",
    model,
    isConfigured: () => Boolean(apiKey),
    async complete(prompt, opts: CompleteOpts = {}) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const data = await postJson(url, {
        timeoutMs: opts.timeoutMs,
        body: {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: opts.maxTokens ?? 2048,
            temperature: opts.temperature ?? 0.2,
            ...(opts.responseJson ? { responseMimeType: "application/json" } : {}),
          },
        },
      });
      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.map((p: any) => p?.text ?? "").join("");
      if (!text) throw new Error("gemini: empty response");
      return text;
    },
  };
}
