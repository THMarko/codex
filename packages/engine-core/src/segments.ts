import type { Quality } from './history';
import { flattenWorkout, type FlatSegment, type Step } from './workouts';

export type ActualSegmentMapping = {
  path: string;
  // These are half-open sample bounds in one actual activity, ordered by the plan.
  startSample: number;
  endSample: number;
  source: 'EXPLICIT_MAPPING' | 'CONFIRMED_PROVIDER_LAP';
  quality: Quality;
  elapsedS?: number | null;
  movingS?: number | null;
  distanceM?: number | null;
  conditions?: 'TYPICAL' | 'UNUSUAL' | 'UNKNOWN';
};

type DoseBasis = 'TIME' | 'DISTANCE';
type Dose = { basis: DoseBasis; planned: number; actual: number | null };
type SegmentReason = 'LOW_MAPPING_QUALITY' | 'INVALID_MOVING_DURATION' | 'UNUSUAL_CONDITIONS'
  | 'MISSING_PACE_MEASUREMENT' | 'DIFFERENT_WORK_DOSE';
type SegmentResult = {
  path: string;
  source: ActualSegmentMapping['source'];
  quality: Quality;
  startSample: number;
  endSample: number;
  elapsedS: number | null;
  movingS: number | null;
  distanceM: number | null;
  actualSpeedMps: number | null;
  speedError: number | null;
  inBand: boolean | null;
  completion: number | null;
  reasons: SegmentReason[];
};

type ComparablePaces = {
  basis: DoseBasis;
  plannedDose: number;
  anchorId: string;
  samples: { path: string; speedMps: number }[];
};

type CompletionSummary = {
  plannedSteps: number;
  measuredSteps: number;
  coverage: number | null;
  completion: number | null;
};

export type SegmentSummary = {
  status: 'SUMMARY_ONLY' | 'SEGMENTS';
  reasons: ('NO_EXPLICIT_MAPPING' | 'INVALID_EXPLICIT_MAPPING')[];
  matchedSteps: number;
  segments: SegmentResult[];
  workCompletion: number | null;
  workCoverage: number | null;
  completionByBasis: Record<DoseBasis, CompletionSummary>;
  validPaceWork: number;
  plannedPaceWork: number;
  paceCoverage: number | null;
  inBandFraction: number | null;
  paceGroups: (ComparablePaces & { repConsistency: number | null; firstLastDelta: number | null })[];
};

function prescribedWork(step: FlatSegment['segment']): { basis: DoseBasis; planned: number } | null {
  const { end, role, optional } = step;
  if (optional || (role !== 'WORK' && role !== 'EASY')) return null;
  if (end.by === 'TIME') return { basis: 'TIME', planned: end.seconds };
  if (end.by === 'DISTANCE') return { basis: 'DISTANCE', planned: end.meters };
  return null;
}

function orderedMappings(flattened: readonly FlatSegment[], mappings: readonly ActualSegmentMapping[]) {
  const positions = new Map(flattened.map(({ path }, position) => [path, position]));
  const ordered: { mapping: ActualSegmentMapping; position: number }[] = [];
  const usedPaths = new Set<string>();
  for (const mapping of mappings) {
    if (!mapping || !['EXPLICIT_MAPPING', 'CONFIRMED_PROVIDER_LAP'].includes(mapping.source) ||
      !['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'].includes(mapping.quality) ||
      !Number.isSafeInteger(mapping.startSample) || !Number.isSafeInteger(mapping.endSample) ||
      mapping.startSample < 0 || mapping.endSample <= mapping.startSample || usedPaths.has(mapping.path)) return null;
    const position = positions.get(mapping.path);
    if (position === undefined) return null;
    usedPaths.add(mapping.path);
    ordered.push({ mapping, position });
  }
  ordered.sort((a, b) => a.position - b.position);
  if (ordered.some(({ mapping }, index) => index > 0 && mapping.startSample < ordered[index - 1].mapping.endSample)) return null;
  return ordered;
}

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function distance(value: number | null | undefined): number | null {
  return value === 0 ? 0 : positive(value);
}

function ratio(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  const value = numerator / denominator;
  return Number.isFinite(value) ? value : null;
}

function completion(doses: readonly Dose[], basis: DoseBasis): CompletionSummary {
  const relevant = doses.filter(dose => dose.basis === basis);
  let measuredSteps = 0;
  let delivered = 0;
  let measuredPlan = 0;
  for (const { planned, actual } of relevant) {
    if (actual === null) continue;
    measuredSteps++;
    delivered += Math.min(planned, actual);
    measuredPlan += planned;
  }
  return {
    plannedSteps: relevant.length, measuredSteps, coverage: ratio(measuredSteps, relevant.length),
    completion: ratio(delivered, measuredPlan),
  };
}

function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2;
}

function summarizeGroup(group: ComparablePaces): SegmentSummary['paceGroups'][number] {
  const speeds = group.samples.map(sample => sample.speedMps);
  if (speeds.length < 2) return { ...group, repConsistency: null, firstLastDelta: null };
  const center = median(speeds);
  const size = Math.max(1, Math.floor(speeds.length / 4));
  const relativeChange = ratio(median(speeds.slice(-size)), median(speeds.slice(0, size)));
  return {
    ...group,
    repConsistency: ratio(median(speeds.map(speed => Math.abs(speed - center))), center),
    firstLastDelta: relativeChange === null ? null : relativeChange - 1,
  };
}

export function summarizeSegments(steps: readonly Step[], mappings: readonly ActualSegmentMapping[] = []): SegmentSummary {
  const flattened = flattenWorkout(steps);
  const planned = flattened.map(({ segment }) => prescribedWork(segment));
  const dosesByPosition = planned.map<Dose | null>(dose => dose === null ? null : { ...dose, actual: null });
  const plannedPaceWork = flattened.filter(({ segment }, index) => planned[index] && segment.intensity.kind === 'PACE_RANGE').length;
  const ordered = orderedMappings(flattened, mappings);
  const result: SegmentResult[] = [];
  const groups = new Map<string, ComparablePaces>();

  for (const { mapping, position } of ordered ?? []) {
    const { segment, path } = flattened[position];
    const { source, quality, startSample, endSample, conditions } = mapping;
    const reasons: SegmentReason[] = [];
    const measured = quality === 'HIGH' || quality === 'MEDIUM';
    if (!measured) reasons.push('LOW_MAPPING_QUALITY');
    const elapsedS = measured ? positive(mapping.elapsedS) : null;
    let movingS = measured ? positive(mapping.movingS) : null;
    const distanceM = measured ? distance(mapping.distanceM) : null;
    if (movingS !== null && elapsedS !== null && movingS > elapsedS) {
      reasons.push('INVALID_MOVING_DURATION');
      movingS = null;
    }
    const speed = movingS !== null && distanceM !== null ? ratio(distanceM, movingS) : null;
    const actualSpeedMps = speed === 0 ? null : speed;
    const dose = dosesByPosition[position];
    if (dose) dose.actual = dose.basis === 'TIME' ? elapsedS : distanceM;
    const measuredCompletion = dose?.actual == null ? null : ratio(Math.min(dose.planned, dose.actual), dose.planned);
    let speedError = null;
    let inBand = null;

    if (conditions === 'UNUSUAL') reasons.push('UNUSUAL_CONDITIONS');
    const { intensity } = segment;
    if (dose && intensity.kind === 'PACE_RANGE' && quality === 'HIGH' && conditions !== 'UNUSUAL') {
      if (actualSpeedMps === null) reasons.push('MISSING_PACE_MEASUREMENT');
      else {
        const { minSpeedMps, maxSpeedMps, anchorId } = intensity;
        const middle = minSpeedMps + (maxSpeedMps - minSpeedMps) / 2;
        speedError = ratio(actualSpeedMps - middle, middle);
        inBand = actualSpeedMps >= minSpeedMps && actualSpeedMps <= maxSpeedMps;
        // Pace trends compare repetitions with the same prescription and a comparable measured dose.
        const relativeDose = dose.actual === null ? null : ratio(dose.actual, dose.planned);
        if (relativeDose === null || relativeDose < 0.95 || relativeDose > 1.05) reasons.push('DIFFERENT_WORK_DOSE');
        else {
          const key = JSON.stringify([dose.basis, dose.planned, anchorId, minSpeedMps, maxSpeedMps]);
          const group = groups.get(key) ?? { basis: dose.basis, plannedDose: dose.planned, anchorId, samples: [] };
          group.samples.push({ path, speedMps: actualSpeedMps });
          groups.set(key, group);
        }
      }
    }

    result.push({
      path, source, quality, startSample, endSample, elapsedS, movingS, distanceM,
      actualSpeedMps, speedError, inBand, completion: measuredCompletion, reasons,
    });
  }

  const doses = dosesByPosition.filter(dose => dose !== null);
  const time = completion(doses, 'TIME');
  const distanceWork = completion(doses, 'DISTANCE');
  const validPaceWork = result.filter(segment => segment.inBand !== null);
  const reasons: SegmentSummary['reasons'] = ordered === null ? ['INVALID_EXPLICIT_MAPPING'] : mappings.length ? [] : ['NO_EXPLICIT_MAPPING'];
  return {
    status: result.length ? 'SEGMENTS' : 'SUMMARY_ONLY', reasons, matchedSteps: result.length, segments: result,
    workCompletion: time.plannedSteps && distanceWork.plannedSteps ? null : time.completion ?? distanceWork.completion,
    workCoverage: ratio(time.measuredSteps + distanceWork.measuredSteps, doses.length),
    completionByBasis: { TIME: time, DISTANCE: distanceWork },
    validPaceWork: validPaceWork.length, plannedPaceWork,
    paceCoverage: ratio(validPaceWork.length, plannedPaceWork),
    inBandFraction: ratio(validPaceWork.filter(segment => segment.inBand).length, validPaceWork.length),
    paceGroups: [...groups.values()].map(summarizeGroup),
  };
}
