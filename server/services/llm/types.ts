/** Options for a single embed() call. */
export interface EmbedOpts {
  /** Per-call timeout override (ms) — mirrors CompleteOpts.timeoutMs. */
  timeoutMs?: number;
}

/** Options for a single completion. JD/profile are truncated by callers. */
export interface CompleteOpts {
  /** Hard cap on output tokens (enforced on every call — free-tier guardrail). */
  maxTokens?: number;
  /** Ask the provider for raw JSON (sets response_mime_type / response_format). */
  responseJson?: boolean;
  temperature?: number;
  /** Per-call timeout override (ms). */
  timeoutMs?: number;
}

/**
 * Uniform LLM interface — mirrors the connector pattern. Adapters wrap one
 * vendor's HTTP API; callers depend only on this. `null` from getProvider()
 * means no key is set: callers no-op and AI affordances stay hidden.
 */
export interface LlmProvider {
  /** Stable key (e.g. "gemini") — also stored on job_matches.provider. */
  name: string;
  /** Resolved model id (from *_MODEL env or the adapter default). */
  model: string;
  /** True when the required API key is present. */
  isConfigured(): boolean;
  /** Run one completion; returns the model's text. Throws on HTTP/parse error. */
  complete(prompt: string, opts?: CompleteOpts): Promise<string>;
  /**
   * OPTIONAL batch embedding — returns one vector per input text, same order.
   * Only implemented where the vendor offers an embedding endpoint (Gemini).
   * Callers (e.g. ats.ts) must treat a missing embed(), a throw, or malformed
   * output as "no embedding available" and degrade gracefully — never hard-fail.
   */
  embed?(texts: string[], opts?: EmbedOpts): Promise<number[][]>;
}
