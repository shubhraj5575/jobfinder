import type { CompleteOpts, LlmProvider } from "./types.ts";
import { postJson } from "./http.ts";

/**
 * Anthropic Claude adapter. Defaults to claude-opus-4-8; set CLAUDE_MODEL to
 * a cheaper model (e.g. claude-haiku-4-5) for high-volume scoring if you prefer.
 * Note: temperature is intentionally NOT sent — current Opus/Fable models reject
 * sampling params.
 */
export function claudeProvider(): LlmProvider {
  const apiKey = process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY || "";
  const model = process.env.CLAUDE_MODEL || "claude-opus-4-8";
  return {
    name: "claude",
    model,
    isConfigured: () => Boolean(apiKey),
    async complete(prompt, opts: CompleteOpts = {}) {
      const data = await postJson("https://api.anthropic.com/v1/messages", {
        timeoutMs: opts.timeoutMs,
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: {
          model,
          max_tokens: opts.maxTokens ?? 2048,
          messages: [{ role: "user", content: prompt }],
        },
      });
      const block = (data?.content ?? []).find((b: any) => b?.type === "text");
      const text = block?.text ?? "";
      if (!text) throw new Error("claude: empty response");
      return text;
    },
  };
}
