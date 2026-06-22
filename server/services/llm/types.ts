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
}
