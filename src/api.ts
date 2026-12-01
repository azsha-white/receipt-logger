// Page -> Apps Script transport (DATA.md section 4).
// POST with Content-Type text/plain so the browser sends no CORS preflight (Apps Script cannot answer one),
// and follow Google's redirect to the googleusercontent.com result URL.

export type ApiError = { code: string; message: string; seconds?: number };
export type ApiResult<T = unknown> = { ok: true; data: T } | { ok: false; error: ApiError };

/** Client-side codes, for failures that never reached the script's JSON (not in DATA.md's server list). */
export const CLIENT_ERRORS = {
  NETWORK: 'NETWORK',
  NOT_JSON: 'NOT_JSON',
  BAD_ENVELOPE: 'BAD_ENVELOPE',
} as const;

/** True once the placeholder has been replaced with a real-looking web app URL. */
export function isScriptUrl(url: string): boolean {
  return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url.trim());
}

/** The request body: the DATA.md envelope as a JSON string. */
export function buildEnvelope(session: string, action: string, payload: object = {}): string {
  return JSON.stringify({ session, action, payload });
}

/** Turn a response body into an ApiResult, never throwing. A script crash comes back as an HTML page. */
export function parseApiResponse<T = unknown>(text: string): ApiResult<T> {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: { code: CLIENT_ERRORS.NOT_JSON, message: 'Google sent something the page could not read. Try again in a minute.' } };
  }
  if (body && typeof body === 'object' && 'ok' in body) {
    const b = body as { ok: unknown; data?: unknown; error?: unknown };
    if (b.ok === true) return { ok: true, data: (b.data ?? {}) as T };
    if (b.ok === false && b.error && typeof b.error === 'object') {
      const e = b.error as { code?: unknown; message?: unknown; seconds?: unknown };
      if (typeof e.code === 'string') {
        const error: ApiError = { code: e.code, message: typeof e.message === 'string' ? e.message : '' };
        if (typeof e.seconds === 'number') error.seconds = e.seconds;
        return { ok: false, error };
      }
    }
  }
  return { ok: false, error: { code: CLIENT_ERRORS.BAD_ENVELOPE, message: 'Google sent something the page could not read. Try again in a minute.' } };
}

export async function post<T = unknown>(scriptUrl: string, session: string, action: string, payload: object = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: buildEnvelope(session, action, payload),
      redirect: 'follow',
    });
    return parseApiResponse<T>(await res.text());
  } catch {
    // A CORS block and a dead network look identical from inside the page: fetch rejects with a TypeError.
    return { ok: false, error: { code: CLIENT_ERRORS.NETWORK, message: 'There is no connection right now. Try again in a moment.' } };
  }
}
