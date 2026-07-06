import type { CompleteOpts, EmbedOpts, LlmProvider } from "./types.ts";
import { postJson } from "./http.ts";

/**
 * Google Gemini adapter (free-tier default). Set GEMINI_MODEL to override the
 * model if the default id isn't available on your key's tier.
 */
export function geminiProvider(): LlmProvider {
  const apiKey = process.env.GEMINI_API_KEY ?? "";
  // gemini-2.5-flash: current free-tier flash (verified 2026-06; the older
  // gemini-2.0-flash was shut down). Override with GEMINI_MODEL if your tier
  // offers a newer one (e.g. gemini-3.5-flash / gemini-3.1-flash-lite).
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  // text-embedding-004: current free-tier Gemini embedding model (separate
  // endpoint/model family from the chat models — do NOT reuse `model`).
  // Override with GEMINI_EMBED_MODEL if your tier offers a newer one.
  const embedModel = process.env.GEMINI_EMBED_MODEL || "text-embedding-004";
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
            // Disable "thinking" on 2.5/flash models: otherwise reasoning tokens
            // eat maxOutputTokens and truncate our JSON. Scoring/tailoring want
            // structured output, not deep reasoning. (Override model via env if
            // you pick a model that requires thinking.)
            thinkingConfig: { thinkingBudget: 0 },
            ...(opts.responseJson ? { responseMimeType: "application/json" } : {}),
          },
        },
      });
      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.map((p: any) => p?.text ?? "").join("");
      if (!text) throw new Error("gemini: empty response");
      return text;
    },
    async embed(texts: string[], opts: EmbedOpts = {}): Promise<number[][]> {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${embedModel}:batchEmbedContents?key=${encodeURIComponent(
        apiKey
      )}`;
      const data = await postJson(url, {
        timeoutMs: opts.timeoutMs,
        body: {
          requests: texts.map((text) => ({
            model: `models/${embedModel}`,
            content: { parts: [{ text }] },
          })),
        },
      });
      const embeddings = data?.embeddings ?? [];
      if (embeddings.length !== texts.length) {
        throw new Error("gemini: embedding count mismatch");
      }
      return embeddings.map((e: any) => {
        // Missing/empty values is a malformed response, not a usable vector —
        // throw (symmetric with the count-mismatch throw) so callers degrade.
        if (!Array.isArray(e?.values) || e.values.length === 0) {
          throw new Error("gemini: empty embedding values");
        }
        return e.values;
      });
    },
  };
}
