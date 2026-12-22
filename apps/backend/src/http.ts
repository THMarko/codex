export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: number) {
    super(message);
  }
}

export function json(body: unknown, status = 200, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return body === null ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
}

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'INVALID_BODY', 'Expected a JSON object.');
  }
  return value as Record<string, unknown>;
}

export async function body(request: Request, limit = 24_576): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new ApiError(415, 'MEDIA_TYPE', 'Send application/json.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'INVALID_BODY', 'A JSON body is required.');
  let length = 0;
  let raw = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new ApiError(413, 'BODY_TOO_LARGE', 'The request body is too large.');
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    let value: unknown;
    try { value = JSON.parse(raw + decoder.decode()); }
    catch { throw new ApiError(400, 'INVALID_BODY', 'Invalid JSON.'); }
    return record(value);
  } finally {
    reader.releaseLock();
  }
}

export function sameOrigin(request: Request) {
  if (request.method !== 'GET' && request.headers.get('origin') !== new URL(request.url).origin) {
    throw new ApiError(403, 'INVALID_ORIGIN', 'This request must come from FORTH.');
  }
}

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function calendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || value < '0001-01-01' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
