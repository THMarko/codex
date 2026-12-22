import { dayNumber, localDate } from '../../engine-core/src/dates';
import { maxHistoryDays } from './historyRange';

export type DateRange = { from: string; toExclusive: string };

export type IntervalsErrorCode = 'CONFIGURATION' | 'INVALID_INPUT' | 'AUTHENTICATION' | 'RESTRICTED'
  | 'RATE_LIMITED' | 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID_RESPONSE' | 'UPSTREAM_REJECTED';

const errorMessages: Record<IntervalsErrorCode, string> = {
  CONFIGURATION: 'Intervals.icu is not configured.',
  INVALID_INPUT: 'The Intervals.icu request contains unsupported data.',
  AUTHENTICATION: 'Intervals.icu credentials must be checked.',
  RESTRICTED: 'Intervals.icu denied access to the requested resource.',
  RATE_LIMITED: 'Intervals.icu rate limited the request.',
  TIMEOUT: 'The Intervals.icu request timed out.',
  UNAVAILABLE: 'Intervals.icu is temporarily unavailable.',
  INVALID_RESPONSE: 'Intervals.icu returned an unexpected response.',
  UPSTREAM_REJECTED: 'Intervals.icu rejected the request.',
};

export class IntervalsError extends Error {
  constructor(readonly code: IntervalsErrorCode, readonly upstreamStatus: number | null = null,
              readonly retryAfterSeconds: number | null = null) {
    super(errorMessages[code]);
    this.name = 'IntervalsError';
  }
}

export function rangeQuery(range: DateRange): URLSearchParams {
  try {
    const start = dayNumber(range.from);
    const end = dayNumber(range.toExclusive);
    if (start >= end || end - start > maxHistoryDays) throw new IntervalsError('INVALID_INPUT');
    return new URLSearchParams({ oldest: range.from, newest: localDate(end - 1) });
  } catch {
    throw new IntervalsError('INVALID_INPUT');
  }
}

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    dayNumber(value);
    return true;
  } catch {
    return false;
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
