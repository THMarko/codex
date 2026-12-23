import { useId, useLayoutEffect, useMemo, useState, type CSSProperties, type PointerEvent } from 'react';
import { routePoints, workoutElevation } from './workoutAnalytics';
import type { ActivityDetail } from '../../packages/intervals/src/detail';
import type { analyzeHeartRate, HeartRateZone } from './heartRate';
import './latest-workout-charts.css';

const width = 900;
const height = 240;
const numbers = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const precision = (value: number) => value.toFixed(1);
type ZoneAppearance = { label: string; color: string };
type ChartSample = { x: number; value: number; connectsPrevious: boolean; zone?: ZoneAppearance };
type ChartGroup = { points: ChartSample[]; color?: string };
type HeartRateAnalysis = ReturnType<typeof analyzeHeartRate>;

export function workoutSeconds(value: number) {
  const total = Math.max(0, Math.round(value));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds : minutes + ':' + seconds;
}

function useChartReveal() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!element || !('IntersectionObserver' in window) || element.hasAttribute('data-revealed')) return;
    element.dataset.observed = '';
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      element.dataset.revealed = '';
      observer.disconnect();
    }, { threshold: .2 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return setElement;
}

type Coordinate = [number, number];

export function WorkoutRoute({ coordinates }: { coordinates: (Coordinate | null)[] }) {
  const route = useMemo(() => {
    const points = routePoints(coordinates);
    const paths: string[] = [];
    let current: string[] = [];
    for (const point of points) {
      if (point.index === 0 || !coordinates[point.index - 1]) {
        if (current.length > 1) paths.push(current.join(' '));
        current = [];
      }
      current.push((current.length ? 'L' : 'M') + precision(point.x) + ',' + precision(point.y));
    }
    if (current.length > 1) paths.push(current.join(' '));
    return paths;
  }, [coordinates]);
  const reveal = useChartReveal();
  const gradient = useId();
  if (!route.length) return null;
  return <div ref={reveal} className="latest-workout-route">
    <svg viewBox="0 0 300 160" role="img" aria-label="Recorded GPS route">
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="20" y1="20" x2="280" y2="140">
          <stop stopColor="#71e7bb" />
          <stop offset=".56" stopColor="#82d9ef" />
          <stop offset="1" stopColor="#a3a7ff" />
        </linearGradient>
      </defs>
      {route.map((path, index) => <path key={index} className="latest-workout-route-trace"
        d={path} pathLength="1" fill="none" stroke={'url(#' + gradient + ')'} strokeWidth="2.5"
        strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
    </svg>
  </div>;
}

function collectGroups(samples: ChartSample[]) {
  const groups: ChartGroup[] = [];
  let group: ChartGroup | undefined;
  for (let index = 1; index < samples.length; index++) {
    const sample = samples[index];
    if (!sample.connectsPrevious) {
      group = undefined;
      continue;
    }
    const previous = samples[index - 1];
    const color = previous.zone?.color;
    if (!group || group.color !== color) {
      group = { points: [previous], color };
      groups.push(group);
    }
    group.points.push(sample);
  }
  return groups;
}

function plotPaths(samples: ChartSample[], position: (value: number) => number, ordinate: (value: number) => number, fill: boolean) {
  const paths = new Map<string | undefined, { lines: string[]; areas: string[] }>();
  for (const { points, color } of collectGroups(samples)) {
    // Preserve the first, last and extreme samples of each display column.
    const commands: string[] = [];
    let from = 0;
    while (from < points.length) {
      const column = Math.floor(position(points[from].x));
      let to = from;
      let minimum = from;
      let maximum = from;
      while (to + 1 < points.length && Math.floor(position(points[to + 1].x)) === column) {
        to++;
        if (points[to].value < points[minimum].value) minimum = to;
        if (points[to].value > points[maximum].value) maximum = to;
      }
      for (const index of Array.from(new Set([from, minimum, maximum, to])).sort((a, b) => a - b)) {
        const point = points[index];
        commands.push((commands.length ? 'L' : 'M') + precision(position(point.x)) + ',' + precision(ordinate(point.value)));
      }
      from = to + 1;
    }
    const line = commands.join(' ');
    const collection = paths.get(color) ?? { lines: [], areas: [] };
    collection.lines.push(line);
    if (fill) collection.areas.push(line + ' L' + precision(position(points[points.length - 1].x)) + ',' + height
      + ' L' + precision(position(points[0].x)) + ',' + height + ' Z');
    paths.set(color, collection);
  }
  return [...paths].map(([color, { lines, areas }]) => ({ color, line: lines.join(' '), area: areas.join(' ') }));
}

function nearest(samples: ChartSample[], target: number) {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const pivot = Math.floor((low + high) / 2);
    if (samples[pivot].x < target) low = pivot + 1;
    else high = pivot;
  }
  return low > 0 && target - samples[low - 1].x < samples[low].x - target ? low - 1 : low;
}

type PlotProps = {
  title: string;
  samples: ChartSample[];
  extent: number;
  axisLabel: string;
  unit: string;
  formatX: (value: number) => string;
  xUnit?: string;
  accent?: string;
  formatValue?: (value: number) => string;
  lowerIsHigher?: boolean;
  fill?: boolean;
};

function WorkoutPlot({ title, samples, extent, axisLabel, unit, formatX, xUnit, accent = '#eee', formatValue = numbers.format,
  lowerIsHigher = false, fill = false }: PlotProps) {
  const [cursor, setCursor] = useState<number | null>(null);
  const first = samples[0];
  const graph = useMemo(() => {
    let lowest = Infinity;
    let highest = -Infinity;
    for (const sample of samples) {
      lowest = Math.min(lowest, sample.value);
      highest = Math.max(highest, sample.value);
    }
    const margin = Math.max(highest - lowest, 4) * .09;
    const bottom = lowest - margin;
    const top = highest + margin;
    const position = (value: number) => value / extent * width;
    const ordinate = (value: number) => (lowerIsHigher ? (value - bottom) / (top - bottom) : (top - value) / (top - bottom)) * height;
    const ticks = [0, .25, .5, .75, 1];
    const isolated = new Map<number, ChartSample>();
    samples.forEach((sample, index) => {
      if (!sample.connectsPrevious && !samples[index + 1]?.connectsPrevious) {
        isolated.set(Math.round(position(sample.x)), sample);
      }
    });
    return { position, ordinate, paths: plotPaths(samples, position, ordinate, fill), isolated: [...isolated.values()],
      ticks, marks: ticks.map(fraction => lowerIsHigher ? bottom + fraction * (top - bottom) : top - fraction * (top - bottom)) };
  }, [samples, extent, lowerIsHigher, fill]);
  const { position, ordinate, paths, isolated, ticks, marks } = graph;
  const selected = cursor === null ? null : Math.min(cursor, samples.length - 1);
  const sample = selected === null ? null : samples[selected];
  const xReading = (value: number) => formatX(value) + (xUnit ? ' ' + xUnit : '');
  const at = sample ? xReading(sample.x) : '';
  const reading = sample ? formatValue(sample.value) + ' ' + unit : '';
  const summary = sample ? [at, reading, sample.zone?.label].filter(Boolean).join(' · ') : undefined;
  function seek(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setCursor(nearest(samples, x * extent));
  }
  return <figure className="latest-workout-chart" aria-label={title + ' by ' + axisLabel.toLowerCase()}>
    <div className="latest-workout-chart-y" aria-hidden="true">
      {marks.map((mark, index) => <span key={index}>{formatValue(mark)}</span>)}
    </div>
    <div className="latest-workout-chart-area" role="slider" tabIndex={0} aria-label={'Inspect ' + title + ' samples'}
      aria-valuemin={1} aria-valuemax={samples.length} aria-valuenow={(selected ?? 0) + 1}
      aria-valuetext={summary ?? xReading(first.x) + ' · ' + formatValue(first.value) + ' ' + unit}
      onFocus={() => setCursor(current => current ?? 0)}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        seek(event);
      }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event); }}
      onKeyDown={event => {
        const isBack = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
        const isForward = event.key === 'ArrowRight' || event.key === 'ArrowUp';
        const change = isBack ? -1 : isForward ? 1 : undefined;
        if (change === undefined && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        setCursor(current => event.key === 'Home' ? 0 : event.key === 'End' ? samples.length - 1
          : Math.max(0, Math.min(samples.length - 1, (current ?? 0) + (change ?? 0))));
      }}>
      <svg viewBox={'0 0 ' + width + ' ' + height} preserveAspectRatio="none" aria-hidden="true">
        {ticks.map(tick => <g key={tick} className="latest-workout-chart-grid">
          <line x1={width * tick} x2={width * tick} y1="0" y2={height} vectorEffect="non-scaling-stroke" />
          <line x1="0" x2={width} y1={height * tick} y2={height * tick} vectorEffect="non-scaling-stroke" />
        </g>)}
        <g className="latest-workout-chart-lines">
          {paths.map(({ line, area, color }, index) => <g key={index}>
            {area && <path d={area} className="latest-workout-chart-fill" fill={accent} />}
            <path d={line} fill="none" stroke={color ?? accent} strokeWidth="1.7" strokeLinecap="round"
              strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </g>)}
          {isolated.map((item, index) => <line key={index}
            x1={position(item.x) - 1} x2={position(item.x) + 1} y1={ordinate(item.value)} y2={ordinate(item.value)}
            stroke={item.zone?.color ?? accent} strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
        </g>
        {sample && <line x1={position(sample.x)} x2={position(sample.x)} y1="0" y2={height}
          stroke="#adadad" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {sample && <>
        <span aria-hidden="true" className="latest-workout-chart-marker" style={{
          left: position(sample.x) / width * 100 + '%', top: ordinate(sample.value) / height * 100 + '%',
          color: sample.zone?.color ?? accent,
        }} />
        <div aria-hidden="true" className="latest-workout-chart-tooltip" style={{
          left: 'clamp(min(50%, 4.4rem), ' + position(sample.x) / width * 100 + '%, max(50%, 100% - 4.4rem))',
        }}>
          <span>{at}</span><strong>{reading}</strong>
          {sample.zone && <span style={{ color: sample.zone.color }}>{sample.zone.label}</span>}
        </div>
      </>}
    </div>
    <div className="latest-workout-chart-x" aria-hidden="true">
      {ticks.map(tick => <span key={tick}>{formatX(tick * extent)}</span>)}
    </div>
    <figcaption>{axisLabel} <span>·</span> {unit}</figcaption>
  </figure>;
}

type WorkoutTrendProps = {
  title: string;
  values?: readonly (number | null)[] | null;
  distance?: readonly number[] | null;
  time?: readonly number[] | null;
  unit: string;
  formatValue?: (value: number) => string;
  lowerIsHigher?: boolean;
  fill?: boolean;
  accent?: string;
  useSampleOrder?: boolean;
  emptyMessage?: string;
};

const kilometers = (value: number) => numbers.format(value / 1000);

export function WorkoutTrend({ title, values, distance, time, useSampleOrder, emptyMessage, ...presentation }: WorkoutTrendProps) {
  const domain = distance?.length && distance.length === values?.length ? distance
    : time?.length && time.length === values?.length ? time : undefined;
  const byDistance = domain != null && domain === distance;
  const bySample = !domain && useSampleOrder;
  const reveal = useChartReveal();
  const samples = useMemo(() => {
    if ((!domain && !bySample) || !values) return [];
    const result: ChartSample[] = [];
    for (let index = 0; index < values.length; index++) {
      const value = values[index];
      if (value == null || !Number.isFinite(value)) continue;
      result.push({ x: domain ? domain[index] - domain[0] : index, value,
        connectsPrevious: index > 0 && values[index - 1] != null
          && (!time || time.length !== values.length || time[index] - time[index - 1] <= 30) });
    }
    return result;
  }, [domain, bySample, values, time]);
  const extent = domain ? domain[domain.length - 1] - domain[0] : (values?.length ?? 0) - 1;
  if (!samples.length || extent <= 0) {
    return emptyMessage ? <section className="latest-workout-chart-card" aria-label={title}>
      <h2>{title}</h2>
      <p className="latest-workout-chart-empty">{samples.length === 1
        ? numbers.format(samples[0].value) + ' ' + presentation.unit + ' at the only recorded sample.'
        : emptyMessage}</p>
    </section> : null;
  }
  const useMetres = byDistance && extent < 1000;
  const distanceUnit = useMetres ? 'm' : 'km';
  const axisLabel = byDistance ? 'Distance (' + distanceUnit + ')' : bySample ? 'Recorded samples' : 'Elapsed time';
  const formatX = byDistance ? useMetres ? numbers.format : kilometers : bySample ? (value: number) => numbers.format(value + 1) : workoutSeconds;
  return <section ref={reveal} className="latest-workout-chart-card" aria-label={title}>
    <h2>{title}</h2>
    <WorkoutPlot title={title} samples={samples} extent={extent} axisLabel={axisLabel}
      xUnit={byDistance ? distanceUnit : undefined} formatX={formatX} {...presentation} />
  </section>;
}

export function WorkoutElevation({ detail }: { detail: ActivityDetail }) {
  const series = useMemo(() => workoutElevation(detail), [detail]);
  return <WorkoutTrend title="Elevation" {...series} unit="m" fill useSampleOrder accent="#a8bafa"
    emptyMessage="No elevation measurements are available for this workout." />;
}

function zoneBpm(zone: HeartRateZone) {
  if (zone.minBpm === null) return zone.maxBpm === null ? '' : '≤ ' + zone.maxBpm + ' bpm';
  return zone.maxBpm === null ? '≥ ' + zone.minBpm + ' bpm' : zone.minBpm + '–' + zone.maxBpm + ' bpm';
}

const bpm = (value: number) => String(Math.round(value));

export function WorkoutHeartRate({ analysis, average, maximum }: {
  analysis?: HeartRateAnalysis | null;
  average?: number | null;
  maximum?: number | null;
}) {
  const plotReveal = useChartReveal();
  const zonesReveal = useChartReveal();
  const zones = analysis?.zones;
  const samples = useMemo(() => analysis?.samples.map(sample => ({
    x: sample.seconds,
    value: sample.bpm,
    connectsPrevious: sample.connectsPrevious,
    zone: sample.zone === null ? undefined : analysis.zones[sample.zone],
  })) ?? [], [analysis]);
  const elapsed = analysis?.elapsedSeconds ?? 0;
  const mean = average ?? analysis?.averageBpm;
  const peak = maximum ?? analysis?.maxBpm;
  const plotAvailable = samples.length > 0 && elapsed > 0;
  const measured = analysis?.measuredSeconds ?? 0;
  const canBreakDown = Boolean(zones?.length && measured > 0);
  return <>
    <section ref={plotReveal} className="latest-workout-chart-card latest-workout-heart" aria-label="Heart Rate">
      <h2>Heart Rate</h2>
      {(mean != null || peak != null) && <dl className="latest-workout-heart-summary">
        {mean != null && <div><dt>Average HR</dt><dd>{bpm(mean)} <small>bpm</small></dd></div>}
        {peak != null && <div><dt>Max HR</dt><dd>{bpm(peak)} <small>bpm</small></dd></div>}
      </dl>}
      {plotAvailable && <WorkoutPlot title="Heart rate" samples={samples} extent={elapsed}
        axisLabel="Elapsed time" unit="bpm" formatX={workoutSeconds} formatValue={bpm} />}
      {!plotAvailable && mean == null && peak == null && <p className="latest-workout-chart-empty">No heart rate was recorded.</p>}
    </section>
    <section ref={zonesReveal} className="latest-workout-chart-card latest-workout-zones" aria-label="Heart Rate Zones">
      <h2>Heart Rate Zones</h2>
      {canBreakDown ? <ul>{zones?.map(zone => <li key={zone.index} style={{
        '--workout-zone-color': zone.color, '--workout-zone-width': zone.percent + '%',
      } as CSSProperties}>
        <div className="latest-workout-zone-label">
          <strong>{zone.label}</strong>
          <span>{zoneBpm(zone)}</span>
        </div>
        <div className="latest-workout-zone-bar" aria-hidden="true"><span /></div>
        <div className="latest-workout-zone-total">
          <strong>{workoutSeconds(zone.seconds)}</strong><span>{numbers.format(zone.percent)}%</span>
        </div>
      </li>)}</ul> :
        <p className="latest-workout-chart-empty">{!plotAvailable ? 'Heart rate zones require a recorded heart rate time series.'
          : !zones?.length ? 'Set up heart rate zones for this sport to see your zone breakdown.'
          : 'There was not enough valid recorded time to calculate heart rate zones.'}</p>}
    </section>
  </>;
}
