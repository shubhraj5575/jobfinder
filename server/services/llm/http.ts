/** Minimal POST→JSON helper with timeout + error wrap, shared by all adapters. */
export async function postJson(
  url: string,
  opts: {
    headers?: Record<string, string>;
    body: unknown;
    timeoutMs?: number;
  }
): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(opts.headers ?? {}) },
      body: JSON.stringify(opts.body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30000),
    });
  } catch (e) {
    throw new Error(`request failed: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}
