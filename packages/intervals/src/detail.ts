import { IntervalsError, isObject } from './contract';

const streamTypes = new Set(['time', 'distance', 'heartrate', 'velocity_smooth', 'altitude', 'cadence', 'latlng']);
type Sample = number | [number, number] | null;
export type ActivityDetail = {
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
    const samples = row.data.map((value, index) => validSample(value, second[index], coordinates));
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
