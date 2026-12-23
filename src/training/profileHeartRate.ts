import type { HeartRateSettings } from './heartRate';

export const heartRateSports = [
  ['RUN_OUTDOOR', 'Outdoor running'], ['RUN_INDOOR', 'Indoor running'], ['WALK', 'Walking'], ['HIKE', 'Hiking'],
  ['BIKE_OUTDOOR', 'Outdoor cycling'], ['BIKE_INDOOR', 'Indoor cycling'], ['POOL_SWIM', 'Pool swimming'],
  ['OPEN_WATER_SWIM', 'Open water swimming'], ['STRENGTH', 'Strength training'], ['MOBILITY', 'Mobility'],
  ['FOLK_DANCE', 'Folk dance'], ['OTHER', 'Other'],
] as const;

export type HeartRateSport = typeof heartRateSports[number][0];
type SportZoneSettings = { unit: 'bpm' | '%'; limits: number[] };
export type ProfileHeartRate = { maxBpm?: number; sports: Partial<Record<HeartRateSport, SportZoneSettings>> };

export function validZoneLimits(limits: readonly number[], unit: SportZoneSettings['unit']) {
  return limits.length === 4 && limits.every((value, i) => Number.isInteger(value) && value > 0
    && value < (unit === '%' ? 100 : 301) && (i === 0 || value > limits[i - 1]));
}

export function readProfileHeartRate(value: unknown): ProfileHeartRate | undefined {
  if (!value || typeof value !== 'object') return;
  const input = value as Partial<ProfileHeartRate>;
  const sports: ProfileHeartRate['sports'] = {};
  for (const [sport] of heartRateSports) {
    const row = input.sports?.[sport];
    if (row && (row.unit === 'bpm' || row.unit === '%') && Array.isArray(row.limits) && validZoneLimits(row.limits, row.unit)) {
      sports[sport] = { unit: row.unit, limits: row.limits };
    }
  }
  const maxBpm = typeof input.maxBpm === 'number' && Number.isInteger(input.maxBpm)
    && input.maxBpm > 0 && input.maxBpm <= 300 ? input.maxBpm : undefined;
  return maxBpm !== undefined || Object.keys(sports).length ? { ...(maxBpm !== undefined ? { maxBpm } : {}), sports } : undefined;
}

export function configuredHeartRate(stored: ProfileHeartRate | undefined, sport: string, type: string | undefined, imported: HeartRateSettings | undefined | null) {
  if (!stored) return imported ?? null;
  const profileSport = sport === 'OTHER' && type
    ? /(?:ride|cycling|bike)/i.test(type) ? 'BIKE_OUTDOOR' : /swim/i.test(type) ? 'OPEN_WATER_SWIM' : 'OTHER'
    : sport;
  if (!heartRateSports.some(([key]) => key === profileSport)) return imported ?? null;
  const custom = stored.sports[profileSport as HeartRateSport];
  if (custom?.unit === 'bpm') return { upperBpm: custom.limits };
  if (custom?.unit === '%' && (stored.maxBpm || imported?.maxBpm)) {
    return { upperPercent: custom.limits, maxBpm: stored.maxBpm ?? imported?.maxBpm };
  }
  return imported ?? null;
}
