import type { LlmProvider } from "./types.ts";
import { geminiProvider } from "./gemini.ts";
import { claudeProvider } from "./claude.ts";
import { openaiProvider } from "./openai.ts";
import { openrouterProvider } from "./openrouter.ts";

export type { LlmProvider, CompleteOpts } from "./types.ts";
export { MockProvider } from "./mock.ts";

/** Free-tier-first preference order when LLM_PROVIDER isn't set. */
export const PREFERENCE_ORDER = ["gemini", "claude", "openai", "openrouter"] as const;

const FACTORIES: Record<string, () => LlmProvider> = {
  gemini: geminiProvider,
  claude: claudeProvider,
  openai: openaiProvider,
  openrouter: openrouterProvider,
};

/**
 * Pick an LLM provider: LLM_PROVIDER env if set (and configured), else the first
 * configured provider in PREFERENCE_ORDER. Returns null when none are configured
 * → callers no-op and the app runs fully without AI. Built fresh each call so it
 * reflects the current env (and is trivially testable).
 */
export function getProvider(): LlmProvider | null {
  const forced = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (forced) {
    const factory = FACTORIES[forced];
    if (!factory) return null;
    const p = factory();
    return p.isConfigured() ? p : null;
  }
  for (const name of PREFERENCE_ORDER) {
    const p = FACTORIES[name]();
    if (p.isConfigured()) return p;
  }
  return null;
}

/** Lightweight status for /api/meta — never exposes keys. */
export function llmStatus(): { configured: boolean; provider: string | null } {
  const p = getProvider();
  return { configured: Boolean(p), provider: p?.name ?? null };
}
