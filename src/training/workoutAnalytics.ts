import type { ActivityDetail } from '../../packages/intervals/src/detail';

export type Metric = 'heartrate' | 'pace' | 'speed' | 'altitude' | 'cadence' | 'distance';
const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function axis(stream: readonly unknown[] | undefined) {
  if (!stream || stream.length < 2) return null;
  let previous = -Infinity;
  const data: number[] = [];
  for (const value of stream) {
    const n = number(value);
    if (n === null || n < 0 || n < previous) return null;
    data.push(n);
    previous = n;
  }
  return data[data.length - 1] > data[0] ? data : null;
}

export function workoutElevation(detail: ActivityDetail) {
  const getStream = (type: string) => detail.streams.find(stream => stream.type === type)?.samples;
  const measured = getStream('altitude')?.map(number);
  const corrected = getStream('fixed_altitude')?.map(number);
  const hasProfile = (values: (number | null)[] | undefined) =>
    (values?.filter(value => value !== null).length ?? 0) >= 2;
  const values = hasProfile(measured) ? measured
    : hasProfile(corrected) ? corrected
    : measured?.some(value => value !== null) ? measured : corrected;
  const matchAxis = (type: string) => {
    const series = getStream(type);
    return series?.length === values?.length ? axis(series) : null;
  };
  return { values, distance: matchAxis('distance'), time: matchAxis('time') };
}

export function parseActivity(detail: ActivityDetail, sport: string) {
  const streams = new Map(detail.streams.map(row => [row.type, row.samples]));
  const time = axis(streams.get('time'));
  const distance = axis(streams.get('distance'));
  const length = time?.length ?? distance?.length ?? streams.get('latlng')?.length ?? 0;
  const aligned = (type: string) => {
    const values = streams.get(type);
    return values?.length === length ? values : undefined;
  };
  const numeric = (type: string, sign = 1, factor = 1) => aligned(type)?.map(value => {
    const n = number(value);
    return n === null || (sign && n < 0) ? null : n * factor;
  });
  const run = sport === 'RUN_OUTDOOR' || sport === 'RUN_INDOOR';
  const speed = numeric('velocity_smooth', 1, 3.6);
  const metrics: Partial<Record<Metric, (number | null)[]>> = {
    heartrate: numeric('heartrate')?.map(v => v !== null && v > 0 ? v : null),
    pace: run ? speed?.map(v => v !== null && v >= 1.8 ? 3600 / v : null) : undefined,
    speed, altitude: numeric('altitude', 0) ?? numeric('fixed_altitude', 0), cadence: numeric('cadence'),
    distance: numeric('distance', 1, .001),
  };
  const coordinates = aligned('latlng')?.map(value => Array.isArray(value)
    && Math.abs(value[0]) <= 90 && Math.abs(value[1]) <= 180 ? value : null) ?? [];
  const intervals = detail.intervals.filter(row => row.startIndex >= 0 && row.endIndex < length && row.endIndex > row.startIndex);
  return { time, distance: distance?.length === length ? distance : null, length, metrics,
    coordinates, intervals, run };
}

export function valueRange(data: (number | null)[], start: number, end: number) {
  let count = 0, min = Infinity, max = -Infinity, total = 0;
  for (let i = start; i <= end; i++) {
    const value = data[i];
    if (value == null) continue;
    count++; total += value; min = Math.min(min, value); max = Math.max(max, value);
  }
  return count ? { min, max, mean: total / count, count } : null;
}

export function kilometerSplits(time: number[], distance: number[]) {
  const origin = distance[0];
  let boundary = origin + 1000;
  let lastTime = time[0];
  let reliable = true;
  let km = 1;
  const result: { km: number; seconds: number; index: number }[] = [];
  for (let i = 1; i < time.length; i++) {
    const span = distance[i] - distance[i - 1];
    const elapsed = time[i] - time[i - 1];
    if (span > 200 || elapsed > 30 || (span > 0 && elapsed <= 0)) reliable = false;
    while (boundary <= distance[i] && km <= 1000 && span > 0) {
      const at = time[i - 1] + (boundary - distance[i - 1]) / span * elapsed;
      if (reliable && at > lastTime) result.push({ km, seconds: at - lastTime, index: i });
      lastTime = at;
      km++;
      boundary += 1000;
      reliable = span <= 200 && elapsed > 0 && elapsed <= 30;
    }
  }
  return result;
}

export function elevationChange(values: (number | null)[], first: number, last: number) {
  let gain = 0, loss = 0, reference: number | null = null, measured = 0;
  for (let i = first; i <= last; i++) {
    const value = values[i];
    if (value == null) { reference = null; continue; }
    measured++;
    if (reference === null) { reference = value; continue; }
    const delta = value - reference;
    if (Math.abs(delta) < 3) continue;
    if (delta > 0) gain += delta;
    else loss -= delta;
    reference = value;
  }
  return measured >= 4 ? { gain, loss } : null;
}

export function routePoints(coordinates: ([number, number] | null)[]) {
  const anchor = coordinates.find(p=>p !== null);
  if (!anchor) return [];
  const [lat0, lon0] = anchor;
  const horizontal = Math.cos(lat0 * Math.PI / 180);
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
  const points = coordinates.flatMap((point,index) => {
    if (!point) return [];
    const x = ((point[1] - lon0 + 540) % 360 - 180) * horizontal;
    const y = lat0 - point[0];
    left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
    return [{ index, x, y }];
  });
  const scale = Math.min(284 / Math.max(1e-9,right-left), 144 / Math.max(1e-9,bottom-top));
  return points.length >= 2 && (right > left || bottom > top) ? points.map(p=>({
    index:p.index,x:150+(p.x-(left+right)/2)*scale,y:80+(p.y-(top+bottom)/2)*scale,
  })) : [];
}

