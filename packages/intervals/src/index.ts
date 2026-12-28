import { IntervalsError, isDay, isObject, rangeQuery, type DateRange } from './contract';
import { normalizeActivities, normalizeWellness } from './normalize';
import { activityDetailFormatVersion, detailStreamTypes, normalizeDetail, normalizeWorkoutSummary, normalizeWorkoutZones, type ActivityDetail } from './detail';
import { compileIntervalsWorkout, type IntervalsPlannedWorkout } from './workout';

export { IntervalsError, type DateRange, type IntervalsErrorCode } from './contract';
export type { DataQuality, IntervalActivity, IntervalWellness } from './normalize';
export { compileIntervalsWorkout, type IntervalsPlannedWorkout } from './workout';

type LimitWindow = { window15m: number; daily: number };
export type RateLimit = { limit: LimitWindow | null; remaining: LimitWindow | null; retryAfterSeconds: number | null };

const baseUrl = 'https://intervals.icu/api/v1/';
const maxResponseBytes = 4 * 1024 * 1024;
const maxRows = 5000;
const maxWorkouts = 20;
const activityFields = [
  'id', 'source', '_note', 'type', 'trainer', 'pool_length', 'start_date_local', 'start_date', 'distance',
  'moving_time', 'elapsed_time', 'average_heartrate', 'total_elevation_gain',
  'paired_event_id', 'icu_training_load', 'stream_types',
].join(',');
const wellnessFields = ['id', 'sleepSecs', 'restingHR', 'hrv', 'weight', 'bodyFat', 'kcalConsumed', 'steps'].join(',');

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

async function readJson(response: Response): Promise<unknown> {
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
  return parsed;
}

function statusError(status: number, retryAfterSeconds: number | null) {
  if (status === 401) return new IntervalsError('AUTHENTICATION', status);
  if (status === 403) return new IntervalsError('RESTRICTED', status);
  if (status === 429) return new IntervalsError('RATE_LIMITED', status, retryAfterSeconds);
  if (status >= 500) return new IntervalsError('UNAVAILABLE', status, retryAfterSeconds);
  return new IntervalsError('UPSTREAM_REJECTED', status);
}

function sourcePath(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new IntervalsError('INVALID_INPUT');
  return encodeURIComponent(id);
}

function eventPath(id: number) {
  if (!Number.isSafeInteger(id) || id < 1) throw new IntervalsError('INVALID_INPUT');
  return 'athlete/0/events/' + id;
}

type ClientOptions = { apiKey?: string; accessToken?: string; wellness?: boolean; fetch?: typeof fetch; timeoutMs?: number };

export class IntervalsClient {
  #authorization: string;
  #fetch: typeof fetch;
  #timeoutMs: number;
  #wellness: boolean;

  constructor({ apiKey, accessToken, wellness = true, fetch: fetcher = globalThis.fetch?.bind(globalThis), timeoutMs = 12_000 }: ClientOptions = {}) {
    const credential = accessToken ?? apiKey;
    if (typeof window !== 'undefined' || typeof credential !== 'string' || !/^[!-~]{1,512}$/.test(credential)
        || (accessToken !== undefined && apiKey !== undefined)
        || typeof fetcher !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
      throw new IntervalsError('CONFIGURATION');
    }
    this.#authorization = accessToken ? `Bearer ${credential}` : `Basic ${btoa(`API_KEY:${credential}`)}`;
    this.#fetch = fetcher;
    this.#timeoutMs = timeoutMs;
    this.#wellness = wellness;
  }

  async #json(path: string, query: URLSearchParams, method = 'GET', body?: string) {
    const url = new URL(path, baseUrl);
    url.search = query.toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const response = await this.#fetch(url, {
        method, body, signal: controller.signal, redirect: 'manual',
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
      if (method === 'DELETE') await response.body?.cancel();
      return { value: response.status === 204 || method === 'DELETE' ? null : await readJson(response), rateLimit };
    } catch (error) {
      if (error instanceof IntervalsError) throw error;
      throw new IntervalsError(controller.signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE');
    } finally {
      clearTimeout(timer);
    }
  }

  async #rows(path: string, query: URLSearchParams, method = 'GET', body?: string) {
    const { value, rateLimit } = await this.#json(path, query, method, body);
    if (!Array.isArray(value) || value.length > maxRows) throw new IntervalsError('INVALID_RESPONSE');
    return { rows: value, rateLimit };
  }

  async activityExists(id: string) {
    try {
      const { value } = await this.#json('activity/' + sourcePath(id), new URLSearchParams());
      if (!isObject(value) || value.id !== id || value._note) throw new IntervalsError('INVALID_RESPONSE');
      return true;
    } catch (error) {
      if (error instanceof IntervalsError && error.upstreamStatus === 404) return false;
      throw error;
    }
  }

  async getActivityDetail(id: string): Promise<ActivityDetail> {
    const path = 'activity/' + sourcePath(id);
    function optional(error: unknown) {
      if (error instanceof IntervalsError && [403, 404].includes(error.upstreamStatus ?? 0)) return null;
      throw error;
    }
    const [streams, response] = await Promise.all([
      this.#rows(path + '/streams.json', new URLSearchParams({ types: detailStreamTypes.join(',') })).catch(optional),
      this.#json(path, new URLSearchParams({ intervals: 'true' })),
    ]);
    const activity = response.value;
    if (!isObject(activity) || activity.id !== id || activity._note) throw new IntervalsError('INVALID_RESPONSE');

    // Current, matching sport settings take precedence. Activity-scoped BPM boundaries remain
    // available when the API credential does not have permission to read settings.
    const profile = streams?.rows.some(row => isObject(row) && row.type === 'heartrate')
      && typeof activity.type === 'string' && /^[A-Za-z]{1,50}$/.test(activity.type)
      ? await this.#json('athlete/0/sport-settings/' + activity.type, new URLSearchParams()).catch(() => null) : null;
    return {
      ...normalizeDetail(streams?.rows ?? [], activity.icu_intervals),
      formatVersion: activityDetailFormatVersion, summary: normalizeWorkoutSummary(activity),
      heartRateZones: normalizeWorkoutZones(activity, profile?.value),
    };
  }

  async getEvent(id: number) {
    const path = eventPath(id);
    try {
      const { value } = await this.#json(path, new URLSearchParams({ fields: 'id,external_id' }));
      if (!isObject(value) || value.id !== id) throw new IntervalsError('INVALID_RESPONSE');
      return value;
    } catch (error) {
      if (error instanceof IntervalsError && error.upstreamStatus === 404) return null;
      throw error;
    }
  }

  async findEvent(externalId: string, from: string, to: string) {
    if (!isDay(from) || !isDay(to) || from > to) throw new IntervalsError('INVALID_INPUT');
    const { rows } = await this.#rows('athlete/0/events', new URLSearchParams({
      oldest: from, newest: to, category: 'WORKOUT', fields: 'id,external_id',
    }));
    const matching = rows.filter(row => isObject(row) && row.external_id === externalId);
    if (matching.length > 1) throw new IntervalsError('INVALID_RESPONSE');
    const id = (matching[0] as { id?: unknown } | undefined)?.id;
    if (id === undefined) return null;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new IntervalsError('INVALID_RESPONSE');
    return id;
  }

  async cancelEvent(id: number, expectedExternalId: string) {
    const event = await this.getEvent(id);
    if (!event) return;
    if (event.external_id !== expectedExternalId) throw new IntervalsError('RESTRICTED');
    await this.#json(eventPath(id), new URLSearchParams(), 'DELETE');
  }

  async ownAthleteId(): Promise<string | null> {
    const { value } = await this.#json('athlete/0', new URLSearchParams());
    return value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' ? value.id : null;
  }

  async getActivities(range: DateRange) {
    const query = rangeQuery(range);
    query.set('fields', activityFields);
    const { rows, rateLimit } = await this.#rows('athlete/0/activities', query);
    return { ...normalizeActivities(rows, range), rateLimit };
  }

  async getWellness(range: DateRange) {
    const query = rangeQuery(range);
    if (!this.#wellness) return { ...normalizeWellness([], range), rateLimit: { limit: null, remaining: null, retryAfterSeconds: null } };
    query.set('fields', wellnessFields);
    const { rows, rateLimit } = await this.#rows('athlete/0/wellness', query);
    return { ...normalizeWellness(rows, range), rateLimit };
  }

  async upsertWorkouts(sessions: readonly IntervalsPlannedWorkout[]) {
    if (!Array.isArray(sessions) || sessions.length === 0 || sessions.length > maxWorkouts) {
      throw new IntervalsError('INVALID_INPUT');
    }
    const payload = Array.from(sessions, compileIntervalsWorkout);
    const expected = new Set(payload.map(event => event.external_id));
    if (expected.size !== payload.length) throw new IntervalsError('INVALID_INPUT');
    const { rows, rateLimit } = await this.#rows('athlete/0/events/bulk', new URLSearchParams({ upsert: 'true' }), 'POST', JSON.stringify(payload));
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
