import type { CompleteOpts, LlmProvider } from "./types.ts";

/**
 * Test/dev provider — never hits the network. Default for tests so no test
 * makes a real LLM call. Returns a fixed string or delegates to a responder
 * function (which sees the prompt), and counts calls for cache-hit assertions.
 */
export class MockProvider implements LlmProvider {
  name = "mock";
  model = "mock-1";
  calls = 0;
  private responder: (prompt: string, opts?: CompleteOpts) => string;

  constructor(response: string | ((prompt: string, opts?: CompleteOpts) => string) = "{}") {
    this.responder =
      typeof response === "function" ? response : () => response;
  }

  isConfigured(): boolean {
    return true;
  }

  async complete(prompt: string, opts?: CompleteOpts): Promise<string> {
    this.calls++;
    return this.responder(prompt, opts);
  }
}
