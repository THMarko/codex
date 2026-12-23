import { IntervalsError, isDay, isObject } from './contract';

export const activityDetailFormatVersion = 3;
export const detailStreamTypes = ['time', 'distance', 'heartrate', 'velocity_smooth', 'altitude', 'fixed_altitude', 'cadence', 'latlng', 'moving', 'watts'];
const streamTypes = new Set(detailStreamTypes);
const runningTypes = new Set(['Run', 'TrailRun', 'VirtualRun']);
const virtualTypes = new Set(['VirtualRun', 'VirtualRide', 'VirtualRow', 'VirtualSki']);

export type WorkoutSummary = {
  name?: string;
  startLocal?: string;
  activityType?: string;
  indoor?: boolean;
  avgHrBpm?: number;
  maxHrBpm?: number;
  avgCadence?: number;
  avgPowerW?: number;
  calories?: number;
  avgSpeedMps?: number;
  poolLengthM?: number;
  poolLengths?: number;
  liftedKg?: number;
};

export type WorkoutHeartRateZones = {
  upperBpm?: number[];
  upperPercent?: number[];
  maxBpm?: number;
  configuredZoneCount?: number;
};
type Sample = number | [number, number] | null;
export type ActivityDetail = {
  formatVersion?: number;
  summary?: WorkoutSummary;
  heartRateZones?: WorkoutHeartRateZones;
  streams: { type: string; samples: Sample[] }[];
  intervals: { startIndex: number; endIndex: number; type: string | null }[];
};

function validSample(value: unknown, second: unknown, coordinates: boolean): Sample {
  if (!coordinates) return typeof value === 'number' && Number.isFinite(value) ? value : null;
  const pair: readonly unknown[] = Array.isArray(value) ? value : [value, second];
  const [lat, lng] = pair;
  return typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? [lat, lng] : null;
}

export function normalizeDetail(records: unknown[], segments: unknown): ActivityDetail {
  const streams: ActivityDetail['streams'] = [];
  const seen = new Set<string>();
  for (const row of records) {
    if (!isObject(row) || typeof row.type !== 'string' || !streamTypes.has(row.type)
      || !Array.isArray(row.data) || !row.data.length || seen.has(row.type)) continue;
    const coordinates = row.type === 'latlng';
    const second = Array.isArray(row.data2) ? row.data2 : [];
    const samples = row.data.map((value, index) => row.type === 'moving'
      ? value === true || value === 1 ? 1 : value === false || value === 0 ? 0 : null
      : validSample(value, second[index], coordinates));
    if (samples.some(sample => sample !== null)) {
      streams.push({ type: row.type, samples });
      seen.add(row.type);
    }
  }
  if (segments != null && !Array.isArray(segments)) throw new IntervalsError('INVALID_RESPONSE');
  const intervals = (segments ?? []).flatMap(row => {
    if (!isObject(row) || typeof row.start_index !== 'number' || typeof row.end_index !== 'number'
      || !Number.isSafeInteger(row.start_index) || !Number.isSafeInteger(row.end_index)
      || row.start_index < 0 || row.end_index <= row.start_index) return [];
    return [{ startIndex: row.start_index, endIndex: row.end_index,
      type: typeof row.type === 'string' ? row.type.slice(0, 40) : null }];
  });
  return { streams, intervals };
}

const localStart = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/;

function positive(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max ? value : undefined;
}

export function normalizeWorkoutSummary(activity: Record<string, unknown>): WorkoutSummary {
  const name = typeof activity.name === 'string' ? activity.name.trim().slice(0, 200) : undefined;
  const activityType = typeof activity.type === 'string' && /^[A-Za-z]{1,50}$/.test(activity.type) ? activity.type : undefined;
  const startLocal = typeof activity.start_date_local === 'string' && localStart.test(activity.start_date_local)
    && isDay(activity.start_date_local.slice(0, 10)) ? activity.start_date_local : undefined;
  const cadence = positive(activity.average_cadence, 300);
  return {
    name: name || undefined, startLocal, activityType,
    indoor: activityType && virtualTypes.has(activityType) ? true
      : typeof activity.trainer === 'boolean' ? activity.trainer : undefined,
    avgHrBpm: positive(activity.average_heartrate, 300),
    maxHrBpm: positive(activity.max_heartrate, 300),
    avgCadence: cadence === undefined ? undefined : activityType && runningTypes.has(activityType) ? cadence * 2 : cadence,
    avgPowerW: positive(activity.icu_average_watts),
    calories: positive(activity.calories),
    avgSpeedMps: positive(activity.average_speed),
    poolLengthM: positive(activity.pool_length),
    poolLengths: Number.isSafeInteger(activity.lengths) ? positive(activity.lengths) : undefined,
    liftedKg: positive(activity.kg_lifted),
  };
}

function limits(value: unknown, maxBpm: number | undefined): Pick<WorkoutHeartRateZones, 'upperBpm' | 'configuredZoneCount'> {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return {};
  const values = value.slice();
  // A provider's final open-ended cap may be a sentinel. An explicit profile maximum can replace it.
  const configuredZoneCount = values.length;
  if (values.at(-1) === 999) {
    if (maxBpm !== undefined && maxBpm > values[values.length - 2]) values[values.length - 1] = maxBpm;
    else values.pop();
  }
  const upperBpm = configuredZoneCount === 5
    && values.every((bound, index) => Number.isSafeInteger(bound) && bound >= 30 && bound <= 300
      && (index === 0 || bound > values[index - 1])) ? values as number[] : undefined;
  return { configuredZoneCount, ...(upperBpm ? { upperBpm } : {}) };
}

export function normalizeWorkoutZones(activity: Record<string, unknown>, profile: unknown): WorkoutHeartRateZones | undefined {
  const recordedMax = positive(activity.athlete_max_hr, 300);
  const recorded = limits(activity.icu_hr_zones, recordedMax);
  const matching = isObject(profile) && typeof activity.type === 'string'
    && Array.isArray(profile.types) && profile.types.includes(activity.type) ? profile : undefined;
  const maxBpm = positive(matching?.max_hr, 300) ?? recordedMax;
  const current = limits(matching?.hr_zones, maxBpm);
  const zones = current.configuredZoneCount !== undefined ? current : recorded;
  if (zones.configuredZoneCount === undefined && maxBpm === undefined) return undefined;
  return { ...zones, ...(maxBpm === undefined ? {} : { maxBpm }) };
}
