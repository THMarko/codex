import { IntervalsError, isObject, rangeQuery, type DateRange } from './contract';
import { normalizeActivities, normalizeWellness } from './normalize';
import { compileIntervalsWorkout, type IntervalsPlannedWorkout } from './workout';

export { IntervalsError, type DateRange, type IntervalsErrorCode } from './contract';
export type { DataQuality, IntervalActivity, IntervalWellness } from './normalize';
export { compileIntervalsWorkout, type IntervalsPlannedWorkout } from './workout';

type LimitWindow = { window15m: number; daily: number };
export type RateLimit = { limit: LimitWindow | null; remaining: LimitWindow | null; retryAfterSeconds: number | null };

const baseUrl = 'https://intervals.icu/api/v1/athlete/0/';
const maxResponseBytes = 4 * 1024 * 1024;
const maxRows = 5000;
const maxWorkouts = 20;
const activityFields = [
  'id', 'source', '_note', 'type', 'trainer', 'pool_length', 'start_date_local', 'start_date', 'distance',
  'moving_time', 'elapsed_time', 'average_heartrate', 'total_elevation_gain',
].join(',');
const wellnessFields = ['id', 'sleepSecs', 'restingHR', 'hrv', 'weight', 'bodyFat', 'kcalConsumed'].join(',');

function readLimit(value: string | null): LimitWindow | null {
  if (!value || !/^\d+,\s*\d+$/.test(value)) return null;
  const [window15m, daily] = value.split(',').map(Number);
  return Number.isSafeInteger(window15m) && Number.isSafeInteger(daily) ? { window15m, daily } : null;
}

function retryDelay(value: string | null): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number.isSafeInteger(Number(value)) ? Number(value) : null;
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - Date.now()) / 1000)) : null;
}

function readRateLimit(headers: Headers): RateLimit {
  return {
    limit: readLimit(headers.get('X-RateLimit-Limit')),
    remaining: readLimit(headers.get('X-RateLimit-Remaining')),
    retryAfterSeconds: retryDelay(headers.get('Retry-After')),
  };
}

async function readRows(response: Response): Promise<unknown[]> {
  if (Number(response.headers.get('Content-Length')) > maxResponseBytes || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new IntervalsError('INVALID_RESPONSE', response.status);
  }
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxResponseBytes) {
        void reader.cancel().catch(() => {});
        throw new IntervalsError('INVALID_RESPONSE', response.status);
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
  let parsed: unknown;
  try {
    chunks.push(decoder.decode());
    parsed = JSON.parse(chunks.join(''));
  } catch {
    throw new IntervalsError('INVALID_RESPONSE', response.status);
  }
  if (!Array.isArray(parsed) || parsed.length > maxRows) throw new IntervalsError('INVALID_RESPONSE', response.status);
  return parsed;
}

function statusError(status: number, retryAfterSeconds: number | null) {
  if (status === 401) return new IntervalsError('AUTHENTICATION', status);
  if (status === 403) return new IntervalsError('RESTRICTED', status);
  if (status === 429) return new IntervalsError('RATE_LIMITED', status, retryAfterSeconds);
  if (status >= 500) return new IntervalsError('UNAVAILABLE', status, retryAfterSeconds);
  return new IntervalsError('UPSTREAM_REJECTED', status);
}

type ClientOptions = { apiKey?: string; fetch?: typeof fetch; timeoutMs?: number };

export class IntervalsClient {
  #authorization: string;
  #fetch: typeof fetch;
  #timeoutMs: number;

  constructor({ apiKey, fetch: fetcher = globalThis.fetch?.bind(globalThis), timeoutMs = 12_000 }: ClientOptions = {}) {
    if (typeof window !== 'undefined' || typeof apiKey !== 'string' || !/^[!-~]{1,512}$/.test(apiKey)
        || typeof fetcher !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
      throw new IntervalsError('CONFIGURATION');
    }
    this.#authorization = `Basic ${btoa(`API_KEY:${apiKey}`)}`;
    this.#fetch = fetcher;
    this.#timeoutMs = timeoutMs;
  }

  async #request(path: 'activities' | 'wellness' | 'events/bulk', query: URLSearchParams, body?: string) {
    const url = new URL(path, baseUrl);
    url.search = query.toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const response = await this.#fetch(url, {
        method: body === undefined ? 'GET' : 'POST', body, signal: controller.signal, redirect: 'manual',
        headers: {
          Authorization: this.#authorization, Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      });
      const rateLimit = readRateLimit(response.headers);
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw statusError(response.status, rateLimit.retryAfterSeconds);
      }
      return { rows: await readRows(response), rateLimit };
    } catch (error) {
      if (error instanceof IntervalsError) throw error;
      throw new IntervalsError(controller.signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE');
    } finally {
      clearTimeout(timer);
    }
  }

  async getActivities(range: DateRange) {
    const query = rangeQuery(range);
    query.set('fields', activityFields);
    const { rows, rateLimit } = await this.#request('activities', query);
    return { ...normalizeActivities(rows, range), rateLimit };
  }

  async getWellness(range: DateRange) {
    const query = rangeQuery(range);
    query.set('fields', wellnessFields);
    const { rows, rateLimit } = await this.#request('wellness', query);
    return { ...normalizeWellness(rows, range), rateLimit };
  }

  async upsertWorkouts(sessions: readonly IntervalsPlannedWorkout[]) {
    if (!Array.isArray(sessions) || sessions.length === 0 || sessions.length > maxWorkouts) {
      throw new IntervalsError('INVALID_INPUT');
    }
    const payload = Array.from(sessions, compileIntervalsWorkout);
    const expected = new Set(payload.map(event => event.external_id));
    if (expected.size !== payload.length) throw new IntervalsError('INVALID_INPUT');
    const { rows, rateLimit } = await this.#request('events/bulk', new URLSearchParams({ upsert: 'true' }), JSON.stringify(payload));
    const byExternalId = new Map<string, number>();
    const eventIds = new Set<number>();
    for (const row of rows) {
      if (!isObject(row) || typeof row.external_id !== 'string' || !expected.has(row.external_id)
          || typeof row.id !== 'number' || !Number.isSafeInteger(row.id) || row.id <= 0
          || byExternalId.has(row.external_id) || eventIds.has(row.id)) throw new IntervalsError('INVALID_RESPONSE');
      byExternalId.set(row.external_id, row.id);
      eventIds.add(row.id);
    }
    if (byExternalId.size !== expected.size) throw new IntervalsError('INVALID_RESPONSE');
    return {
      records: payload.map(event => ({ externalId: event.external_id, eventId: byExternalId.get(event.external_id)! })),
      rateLimit,
    };
  }
}
