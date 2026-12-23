import type { ActivityDetail } from '../../packages/intervals/src/detail';

export type HeartRateSettings = {
  upperBpm?: readonly number[];
  maxBpm?: number;
  upperPercent?: readonly number[];
};

const zoneStyles = [
  { label: 'Z1 · Warm-up', color: '#8bb8ff' },
  { label: 'Z2 · Fat burn', color: '#58ccb9' },
  { label: 'Z3 · Aerobic', color: '#b5d97a' },
  { label: 'Z4 · Anaerobic', color: '#ffc17a' },
  { label: 'Z5 · Peak', color: '#ff858d' },
] as const;
export type HeartRateZoneIndex = 0 | 1 | 2 | 3 | 4;
export type HeartRateZone = {
  index: HeartRateZoneIndex;
  label: string;
  color: string;
  minBpm: number | null;
  maxBpm: number | null;
  seconds: number;
  percent: number;
};
export type HeartRateSample = {
  index: number;
  seconds: number;
  bpm: number;
  zone: HeartRateZoneIndex | null;
  connectsPrevious: boolean;
};

type SettingsDetail = ActivityDetail & { heartRateZones?: HeartRateSettings };
type ZoneLimits = Pick<HeartRateZone, 'minBpm' | 'maxBpm'>;

function ascendingLimits(limits: readonly number[] | undefined, max: number) {
  return (limits?.length === 4 || limits?.length === 5)
    && limits.every((value, index) => Number.isFinite(value) && value > 0 && value <= max
      && (index === 0 || value > limits[index - 1]));
}

export function heartRateZoneLimits(settings: HeartRateSettings | null | undefined): ZoneLimits[] {
  if (!settings) return [];
  const { upperBpm, upperPercent, maxBpm } = settings;
  let thresholds: number[] | undefined;
  if (upperBpm && ascendingLimits(upperBpm, Infinity)) {
    thresholds = upperBpm.map(Math.floor);
  } else if (upperPercent && ascendingLimits(upperPercent, 100) && maxBpm && Number.isFinite(maxBpm) && maxBpm > 0) {
    thresholds = upperPercent.map(percent => Math.floor(maxBpm * percent / 100));
  }
  if (!thresholds || !ascendingLimits(thresholds, Infinity)) return [];
  return zoneStyles.map((_, index) => ({
    minBpm: index === 0 ? null : thresholds[index - 1] + 1,
    maxBpm: index === 4 ? null : thresholds[index],
  }));
}

function sampleBpm(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function elapsedTimes(values: readonly unknown[] | undefined, length: number) {
  if (values?.length !== length) return [];
  let previous = -1;
  return values.map(value => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value < previous) return null;
    previous = value;
    return value;
  });
}

function recordingGapLimit(times: readonly (number | null)[]) {
  const intervals: number[] = [];
  for (let index = 1; index < times.length; index++) {
    const before = times[index - 1], after = times[index];
    if (before != null && after != null && after > before) intervals.push(after - before);
  }
  intervals.sort((a, b) => a - b);
  const cadence = intervals[Math.floor((intervals.length - 1) / 2)] ?? 1;
  // Allow ordinary variation in recording cadence without bridging an extended pause.
  return Math.min(15, Math.max(3, cadence * 3));
}

function zoneIndex(limits: readonly ZoneLimits[], bpm: number): HeartRateZoneIndex | null {
  if (!limits.length) return null;
  // Profile upper limits are inclusive, and the highest zone includes observations above the configured maximum.
  return limits.findIndex(limit => limit.maxBpm === null || Math.round(bpm) <= limit.maxBpm) as HeartRateZoneIndex;
}

export function analyzeHeartRate(detail: SettingsDetail, settings: HeartRateSettings | null = detail.heartRateZones ?? null) {
  const stream = (name: string) => detail.streams.find(row => row.type === name)?.samples;
  const heartRates = stream('heartrate')?.map(sampleBpm) ?? [];
  const times = elapsedTimes(stream('time'), heartRates.length);
  const first = times.find(value => value !== null) ?? 0;
  const last = times.reduce<number>((latest, value) => value ?? latest, first);
  const limit = recordingGapLimit(times);
  const movement = stream('moving');
  const hasMovement = movement?.length === times.length && movement.some(value => value === 0 || value === 1);
  const limits = heartRateZoneLimits(settings);
  const zoneSeconds = zoneStyles.map(() => 0);
  const samples: HeartRateSample[] = [];
  let measuredSeconds = 0;
  let weightedBpm = 0;
  let maxBpm: number | null = null;
  for (let index = 0; index < heartRates.length; index++) {
    const bpm = heartRates[index];
    if (bpm === null) continue;
    maxBpm = Math.max(maxBpm ?? bpm, bpm);
    const time = times[index];
    if (time == null) continue;
    const previousTime = times[index - 1];
    const previousBpm = heartRates[index - 1];
    const seconds = previousTime == null ? 0 : time - previousTime;
    // The preceding measurement represents the interval until this sample. Both endpoints must be measured.
    const connectsPrevious = previousBpm != null && seconds > 0 && seconds <= limit
      && (!hasMovement || movement[index - 1] === 1);
    if (connectsPrevious) {
      measuredSeconds += seconds;
      weightedBpm += previousBpm * seconds;
      const zone = zoneIndex(limits, previousBpm);
      if (zone !== null) zoneSeconds[zone] += seconds;
    }
    samples.push({ index, seconds: time - first, bpm, zone: zoneIndex(limits, bpm), connectsPrevious });
  }

  const zones: HeartRateZone[] = limits.map(({ minBpm, maxBpm }, index) => ({
    index: index as HeartRateZoneIndex,
    ...zoneStyles[index],
    minBpm,
    maxBpm,
    seconds: zoneSeconds[index],
    percent: measuredSeconds ? zoneSeconds[index] / measuredSeconds * 100 : 0,
  }));
  return {
    samples,
    elapsedSeconds: last - first,
    measuredSeconds,
    averageBpm: measuredSeconds ? weightedBpm / measuredSeconds : null,
    maxBpm,
    zones,
  };
}
