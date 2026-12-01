export const KEY_ID = 'gyv_k_sandbox_00000000000000000000000000000000';
export const PRIVATE_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');

export interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export interface Reply {
  status: number;
  /** Sent as JSON when set. */
  body?: unknown;
  /** Sent verbatim instead of body, for non-JSON responses such as a proxy page. */
  raw?: string;
}

/** A fetch stand-in that records every call and answers with the reply the test chooses. */
export function fakeFetch(respond: (c: Captured) => Reply) {
  const calls: Captured[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const captured: Captured = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(captured);
    const r = respond(captured);
    const text = r.raw !== undefined ? r.raw : r.body === undefined ? '' : JSON.stringify(r.body);
    return new Response(text, { status: r.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
