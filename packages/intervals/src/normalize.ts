import { compareText } from '../../engine-core/src/dates';
import type { Sport } from '../../engine-core/src/history';
import { isDay, isObject, type DateRange } from './contract';

export type IntervalActivity = {
  sourceId: string;
  source: 'intervals_icu';
  upstreamSource: string | null;
  localDate: string;
  startedAt: string | null;
  sport: Sport;
  distanceM: number | null;
  movingS: number | null;
  elapsedS: number | null;
  avgHrBpm: number | null;
  ascentM: number | null;
  trainingLoad?: number;
  pairedEventId?: number;
  streamTypes?: string[];
};

export type IntervalWellness = {
  localDate: string;
  sleepSeconds: number | null;
  restingHrBpm: number | null;
  hrvMs: number | null;
  weightKg: number | null;
  bodyFatPercent: number | null;
  steps?: number;
  caloriesConsumedKcal: number | null;
};

export type DataQuality = {
  received: number;
  rejected: number;
  duplicates: number;
  conflicts: number;
  invalidMetrics: number;
  restricted: number;
  restrictedDays: string[];
  empty: number;
};

const localTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/;
const zonedTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?[0-5]\d)$/;

function getLocalDay(value: unknown): string | null {
  if (typeof value !== 'string' || !localTime.test(value)) return null;
  const day = value.slice(0, 10);
  return isDay(day) ? day : null;
}

function toUtc(value: unknown): string | null {
  if (typeof value !== 'string' || !zonedTime.test(value) || !isDay(value.slice(0, 10))) return null;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return null;
  const stamp = new Date(instant).toISOString();
  return isDay(stamp.slice(0, 10)) ? stamp : null;
}

function metric(value: unknown, quality: DataQuality, validate: (n: number) => boolean): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value) && validate(value)) return value;
  quality.invalidMetrics++;
  return null;
}

const nonnegative = (n: number) => n >= 0;
const seconds = (n: number) => Number.isSafeInteger(n) && n >= 0;
const positive = (n: number) => n > 0;

function classifySport(row: Record<string, unknown>): Sport {
  switch (row.type) {
    case 'Run': return row.trainer === true ? 'RUN_INDOOR' : 'RUN_OUTDOOR';
    case 'TrailRun': return 'RUN_OUTDOOR';
    case 'VirtualRun': return 'RUN_INDOOR';
    case 'Ride': return row.trainer === true ? 'BIKE_INDOOR' : 'OTHER';
    case 'VirtualRide': return 'BIKE_INDOOR';
    case 'Swim': return typeof row.pool_length === 'number' && row.pool_length > 0 ? 'POOL_SWIM' : 'OTHER';
    case 'Hike': return 'HIKE';
    case 'Walk': return 'WALK';
    case 'WeightTraining': return 'STRENGTH';
    default: return 'OTHER';
  }
}

function inRange(day: string, range: DateRange) {
  return day >= range.from && day < range.toExclusive;
}

type Parsed<T> = { id: string; record: T } | 'RESTRICTED' | 'EMPTY' | null;

function readActivity(row: Record<string, unknown>, range: DateRange, quality: DataQuality): Parsed<IntervalActivity> {
  const { id, source, _note: note } = row;
  const day = getLocalDay(row.start_date_local);
  const upstreamSource = typeof source === 'string' && /^[a-z][a-z0-9_-]{0,39}$/i.test(source)
    ? source.toUpperCase() : null;
  if (upstreamSource === 'STRAVA' || Object.keys(row).length === 0
      || (typeof note === 'string' && /not available via the API/i.test(note))) {
    if (day && inRange(day, range)) quality.restrictedDays.push(day);
    return 'RESTRICTED';
  }
  if (typeof id !== 'string' || id.length === 0 || id.length > 128 || /[\s\u0000-\u001f\u007f]/u.test(id)
      || !day || !inRange(day, range) || typeof row.type !== 'string' || row.type.length === 0) return null;
  let movingS = metric(row.moving_time, quality, seconds);
  let elapsedS = metric(row.elapsed_time, quality, seconds);
  if (movingS !== null && elapsedS !== null && movingS > elapsedS) {
    quality.invalidMetrics += 2;
    movingS = null;
    elapsedS = null;
  }
  const startedAt = toUtc(row.start_date);
  if (startedAt === null && row.start_date != null) quality.invalidMetrics++;
  return { id, record: {
    sourceId: id, source: 'intervals_icu', upstreamSource, localDate: day, startedAt,
    sport: classifySport(row), movingS, elapsedS,
    distanceM: metric(row.distance, quality, nonnegative),
    avgHrBpm: metric(row.average_heartrate, quality, positive),
    ascentM: metric(row.total_elevation_gain, quality, nonnegative),
    ...(typeof row.icu_training_load === 'number' && Number.isFinite(row.icu_training_load) && row.icu_training_load >= 0
      ? { trainingLoad: row.icu_training_load } : {}),
    ...(typeof row.paired_event_id === 'number' && Number.isSafeInteger(row.paired_event_id) && row.paired_event_id > 0
      ? { pairedEventId: row.paired_event_id } : {}),
    ...(Array.isArray(row.stream_types) ? { streamTypes: [...new Set(row.stream_types.filter((type): type is string =>
      typeof type === 'string' && /^[a-z0-9_]{1,64}$/i.test(type)))].sort().slice(0, 80) } : {}),
  } };
}

function readWellness(row: Record<string, unknown>, range: DateRange, quality: DataQuality): Parsed<IntervalWellness> {
  const day = row.id;
  if (!isDay(day) || !inRange(day, range)) return null;
  const values = {
    sleepSeconds: metric(row.sleepSecs, quality, n => seconds(n) && n <= 86_400),
    restingHrBpm: metric(row.restingHR, quality, positive),
    hrvMs: metric(row.hrv, quality, positive),
    weightKg: metric(row.weight, quality, positive),
    bodyFatPercent: metric(row.bodyFat, quality, n => n > 0 && n <= 100),
    caloriesConsumedKcal: metric(row.kcalConsumed, quality, nonnegative),
  };
  const steps = metric(row.steps, quality, n => seconds(n) && n <= 2_147_483_647);
  if (Object.values(values).every(value => value === null) && steps === null) return 'EMPTY';
  return { id: day, record: { localDate: day, ...values, ...(steps === null ? {} : { steps }) } };
}

function normalize<T extends { localDate: string }>(rows: readonly unknown[], range: DateRange,
  parse: (row: Record<string, unknown>, range: DateRange, quality: DataQuality) => Parsed<T>) {
  const quality: DataQuality = {
    received: rows.length, rejected: 0, duplicates: 0, conflicts: 0, invalidMetrics: 0,
    restricted: 0, restrictedDays: [], empty: 0,
  };
  const groups = new Map<string, Map<string, T>>();
  for (const row of rows) {
    const parsed = isObject(row) ? parse(row, range, quality) : null;
    if (!parsed) { quality.rejected++; continue; }
    if (parsed === 'EMPTY') { quality.empty++; continue; }
    if (parsed === 'RESTRICTED') { quality.restricted++; continue; }
    const variants = groups.get(parsed.id) ?? new Map<string, T>();
    const signature = JSON.stringify(parsed.record);
    if (variants.has(signature)) quality.duplicates++;
    variants.set(signature, parsed.record);
    groups.set(parsed.id, variants);
  }
  const records: [string, T][] = [];
  for (const [id, variants] of groups) {
    if (variants.size === 1) records.push([id, variants.values().next().value!]);
    else quality.conflicts++;
  }
  records.sort(([leftId, left], [rightId, right]) => compareText(left.localDate, right.localDate) || compareText(leftId, rightId));
  quality.restrictedDays = [...new Set(quality.restrictedDays)].sort(compareText);
  return { records: records.map(([, record]) => record), quality };
}

export function normalizeActivities(rows: readonly unknown[], range: DateRange) {
  return normalize(rows, range, readActivity);
}

export function normalizeWellness(rows: readonly unknown[], range: DateRange) {
  return normalize(rows, range, readWellness);
}
