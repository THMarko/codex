type Range = [number, number];
type Effort = 'LOW' | 'MODERATE' | 'HIGH';

export type End =
  | { by: 'DISTANCE'; meters: number; maxSeconds: number | null }
  | { by: 'TIME'; seconds: number; maxMeters: number | null }
  | { by: 'OPEN'; maxSeconds: number; maxMeters: number | null };

export type PaceRange = {
  kind: 'PACE_RANGE';
  minSpeedMps: number;
  maxSpeedMps: number;
  anchorId: string;
  fallbackEffort: Effort;
  source: 'CALIBRATED' | 'USER_APPROVED';
};

export type Intensity =
  | { kind: 'EFFORT'; low: boolean; instructionKey: string; intended: Effort | 'UNKNOWN' }
  | PaceRange
  | { kind: 'OBSERVED_HR_RANGE'; minBpm: number; maxBpm: number; provenanceId: string; fallbackEffort: Effort };

type SegmentRole = 'WARMUP' | 'WORK' | 'RECOVERY' | 'COOLDOWN' | 'WALK' | 'EASY';
type Segment = {
  kind: 'SEGMENT';
  id: string;
  role: SegmentRole;
  end: End;
  intensity: Intensity;
  notesKey: string | null;
  optional: boolean;
};

export type Step = Segment | {
  kind: 'REPEAT';
  id: string;
  count: number;
  children: readonly Step[];
  omitFinalRecovery: boolean;
};

type RunRole = 'EASY' | 'RECOVERY' | 'LONG' | 'TEMPO' | 'INTERVAL';
type SupportSport = 'WALK' | 'HIKE' | 'BIKE_INDOOR' | 'POOL_SWIM' | 'MOBILITY';
type RunReference = {
  warmupSeconds: number;
  workSeconds: number;
  cooldownSeconds: number;
  maxSessionM: number;
};

type SupportReference =
  | { role: 'SUPPORT'; sport: SupportSport; durationSeconds: number }
  | { role: 'SUPPORT'; sport: 'STRENGTH'; durationSeconds: number; strengthFocus: 'UPPER' | 'LOWER' | 'FULL' | 'CORE'; routineLabel?: 'A' | 'B' };

export type FamiliarWorkoutReference =
  | (RunReference & { role: 'EASY' | 'RECOVERY'; minimumWorkSeconds?: number })
  | (RunReference & { role: 'LONG' | 'TEMPO' })
  | (RunReference & { role: 'INTERVAL'; repeats: number; recoverySeconds: number; omitFinalRecovery?: boolean })
  | SupportReference;

type WorkoutDose = {
  durationRangeS: Range | null;
  distanceRangeM: Range | null;
  runningDistanceRangeM: Range | null;
  targetLowWorkS: number | null;
  targetModerateWorkS: number | null;
  targetHighWorkS: number | null;
  maxLowWorkS: number;
  maxModerateWorkS: number;
  maxHighWorkS: number;
  anchorSnapshotIds: string[];
};

type WorkoutDefinition = {
  id: string;
  steps: readonly Step[];
  maxSessionS: number;
  templateId: string;
  templateVersion: '2.0.0';
  demanding: boolean;
};

export type Workout = WorkoutDose & WorkoutDefinition & (
  | { role: RunRole; sport: 'RUN_OUTDOOR'; maxSessionM: number }
  | {
      role: 'SUPPORT'; sport: SupportSport | 'STRENGTH'; maxSessionM: null;
      strengthFocus?: 'UPPER' | 'LOWER' | 'FULL' | 'CORE'; routineLabel?: 'A' | 'B';
    }
);

const roles: readonly SegmentRole[] = ['WARMUP', 'WORK', 'RECOVERY', 'COOLDOWN', 'WALK', 'EASY'];
const efforts: readonly Effort[] = ['LOW', 'MODERATE', 'HIGH'];
const supportSports: readonly SupportSport[] = ['WALK', 'HIKE', 'BIKE_INDOOR', 'POOL_SWIM', 'MOBILITY'];
const templateIds: Record<RunRole, string> = {
  EASY: 'EASY.TIME', RECOVERY: 'REC.EASY', LONG: 'LONG.EASY', TEMPO: 'TEMPO.CONT', INTERVAL: 'INTERVAL.TIME',
};

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const wholeSeconds = (value: unknown): value is number => positive(value) && Number.isSafeInteger(value);
const validId = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function requireWorkout(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new RangeError(reason);
}

function validateIntensity(intensity: Intensity) {
  requireWorkout(intensity && typeof intensity === 'object', 'Missing segment intensity.');
  if (intensity.kind === 'EFFORT') {
    requireWorkout(validId(intensity.instructionKey) &&
      (intensity.intended === 'UNKNOWN' || efforts.includes(intensity.intended)) &&
      intensity.low === (intensity.intended === 'LOW'), 'Invalid effort intensity.');
  } else if (intensity.kind === 'PACE_RANGE') {
    requireWorkout(positive(intensity.minSpeedMps) && positive(intensity.maxSpeedMps) &&
      intensity.minSpeedMps <= intensity.maxSpeedMps && validId(intensity.anchorId) &&
      efforts.includes(intensity.fallbackEffort) &&
      (intensity.source === 'CALIBRATED' || intensity.source === 'USER_APPROVED'), 'Invalid pace range or anchor.');
  } else {
    requireWorkout(intensity.kind === 'OBSERVED_HR_RANGE' && positive(intensity.minBpm) &&
      positive(intensity.maxBpm) && intensity.minBpm <= intensity.maxBpm &&
      validId(intensity.provenanceId) && efforts.includes(intensity.fallbackEffort), 'Invalid observed heart-rate range.');
  }
}

function validateSegment(segment: Segment) {
  const { end, intensity, role, optional, notesKey } = segment;
  requireWorkout(roles.includes(role) && typeof optional === 'boolean' &&
    (notesKey === null || validId(notesKey)), 'Invalid segment metadata.');
  validateIntensity(intensity);
  const intended = intensity.kind === 'EFFORT' ? intensity.intended : intensity.fallbackEffort;
  requireWorkout(role === 'WORK' || intended === 'LOW' || intended === 'UNKNOWN', 'Higher effort requires a work segment.');
  requireWorkout(end && typeof end === 'object', 'Missing segment end.');
  switch (end.by) {
    case 'DISTANCE':
      requireWorkout(positive(end.meters) &&
        (end.maxSeconds === null || positive(end.maxSeconds)), 'Invalid distance end.');
      return;
    case 'TIME':
      requireWorkout(positive(end.seconds) &&
        (end.maxMeters === null || positive(end.maxMeters)), 'Invalid time end.');
      return;
    case 'OPEN':
      requireWorkout(optional && intensity.kind === 'EFFORT' && positive(end.maxSeconds) &&
        (end.maxMeters === null || positive(end.maxMeters)), 'Open segments must be optional, effort-led and time-bounded.');
      return;
    default:
      throw new RangeError('Unknown segment end.');
  }
}

export type FlatSegment = { path: string; segment: Segment };

export function flattenWorkout(steps: readonly Step[]): FlatSegment[] {
  const flattened: FlatSegment[] = [];
  function visit(sequence: readonly Step[], parentPath: string, depth: number, omitLast = false) {
    requireWorkout(Array.isArray(sequence) && sequence.length > 0, 'Workout sequences must have steps.');
    const ids = new Set<string>();
    for (const [index, step] of (sequence as readonly Step[]).entries()) {
      requireWorkout(step && validId(step.id) && !ids.has(step.id), 'Invalid or duplicate step ID in a sequence.');
      ids.add(step.id);
      const path = parentPath + '/' + step.id.replaceAll('~', '~0').replaceAll('/', '~1');
      if (step.kind === 'SEGMENT') {
        validateSegment(step);
        if (omitLast && index === sequence.length - 1) continue;
        requireWorkout(flattened.length < 60, 'Workout is limited to 60 flattened segments.');
        flattened.push({ path, segment: step });
        continue;
      }
      requireWorkout(step.kind === 'REPEAT' && depth < 2 && Number.isInteger(step.count) &&
        step.count >= 1 && step.count <= 12 && typeof step.omitFinalRecovery === 'boolean' &&
        Array.isArray(step.children) && step.children.length > 0, 'Invalid repeat count, nesting or contents.');
      const last = step.children.at(-1);
      requireWorkout(!step.omitFinalRecovery || (last?.kind === 'SEGMENT' && last.role === 'RECOVERY'),
        'Omitting final recovery requires a final recovery segment.');
      for (let repetition = 1; repetition <= step.count; repetition++) {
        visit(step.children, path + '/' + repetition, depth + 1, step.omitFinalRecovery && repetition === step.count);
      }
    }
  }
  visit(steps, '', 0);
  requireWorkout(flattened.length > 0, 'Workout must contain an executable segment.');
  return flattened;
}

function addRange(total: Range | null, next: Range | null) {
  if (total === null || next === null) return null;
  const sum: Range = [total[0] + next[0], total[1] + next[1]];
  requireWorkout(sum.every(Number.isFinite), 'Workout dose exceeds the supported range.');
  return sum;
}

function segmentDose({ end, intensity, optional, role }: Segment) {
  const pace = intensity.kind === 'PACE_RANGE' ? intensity : null;
  const recoveryInstruction = role === 'RECOVERY' && intensity.kind === 'EFFORT' ? intensity.instructionKey : null;
  const stationary = recoveryInstruction === 'STANDING_RECOVERY' || recoveryInstruction === 'REST';
  const walking = role === 'WALK' || recoveryInstruction === 'WALK_RECOVERY';
  const running = !walking && !stationary;
  let duration: Range | null;
  let distance: Range | null;
  let upperSeconds: number | null;
  let upperMeters: number | null;

  if (end.by === 'DISTANCE') {
    requireWorkout(!stationary, 'Stationary recovery must use a time end.');
    duration = pace ? [end.meters / pace.maxSpeedMps, end.meters / pace.minSpeedMps] : null;
    distance = [end.meters, end.meters];
    // The declared time cap bounds the prescription even when the pace estimate is narrower.
    upperSeconds = end.maxSeconds ?? duration?.[1] ?? null;
    upperMeters = end.meters;
  } else if (end.by === 'TIME') {
    duration = [end.seconds, end.seconds];
    distance = stationary ? [0, 0] : pace ? [end.seconds * pace.minSpeedMps, end.seconds * pace.maxSpeedMps] : null;
    upperSeconds = end.seconds;
    upperMeters = stationary ? 0 : end.maxMeters ?? distance?.[1] ?? null;
  } else {
    duration = [0, end.maxSeconds];
    distance = stationary ? [0, 0] : null;
    upperSeconds = end.maxSeconds;
    upperMeters = stationary ? 0 : end.maxMeters;
  }

  if (duration && upperSeconds !== null) duration = duration.map(value => Math.min(value, upperSeconds)) as Range;
  if (distance && upperMeters !== null) distance = distance.map(value => Math.min(value, upperMeters)) as Range;
  if (optional && duration) duration[0] = 0;
  if (optional && distance) distance[0] = 0;
  return { duration, distance, running, upperSeconds, upperMeters };
}

type CompileInput = { steps: readonly Step[]; maxSessionS: number; maxSessionM: number };

export function compileWorkout({ steps, maxSessionS, maxSessionM }: CompileInput) {
  requireWorkout(positive(maxSessionS) && positive(maxSessionM), 'Workout requires explicit positive time and distance caps.');
  const flattened = flattenWorkout(steps);
  const anchors = new Set<string>();
  const work: Record<Effort, Range | null> = { LOW: [0, 0], MODERATE: [0, 0], HIGH: [0, 0] };
  const workUpper: Record<Effort, number> = { LOW: 0, MODERATE: 0, HIGH: 0 };
  let durationRangeS: Range | null = [0, 0];
  let distanceRangeM: Range | null = [0, 0];
  let runningDistanceRangeM: Range | null = [0, 0];
  let additiveUpperS = 0;
  let knownAdditiveUpperM = 0;
  let hasUnknownDistance = false;

  for (const { segment } of flattened) {
    const dose = segmentDose(segment);
    requireWorkout(dose.upperSeconds !== null && Number.isFinite(dose.upperSeconds), 'Every segment requires a finite time bound.');
    additiveUpperS += dose.upperSeconds;
    knownAdditiveUpperM += dose.upperMeters ?? 0;
    hasUnknownDistance ||= dose.upperMeters === null;
    durationRangeS = addRange(durationRangeS, dose.duration);
    distanceRangeM = addRange(distanceRangeM, dose.distance);
    if (dose.running) runningDistanceRangeM = addRange(runningDistanceRangeM, dose.distance);

    const { intensity, role } = segment;
    if (intensity.kind === 'PACE_RANGE') anchors.add(intensity.anchorId);
    const intended = intensity.kind === 'EFFORT' ? intensity.intended : intensity.fallbackEffort;
    if ((role === 'WORK' || role === 'EASY') && intended !== 'UNKNOWN') {
      work[intended] = addRange(work[intended], dose.duration);
      workUpper[intended] += dose.upperSeconds;
    }
  }

  requireWorkout(additiveUpperS <= maxSessionS && knownAdditiveUpperM <= maxSessionM,
    'The additive segment bounds exceed the approved workout envelope.');
  const exact = (range: Range | null) => range && range[0] === range[1] ? range[0] : null;
  return {
    flattened, durationRangeS, distanceRangeM, runningDistanceRangeM,
    targetLowWorkS: exact(work.LOW), targetModerateWorkS: exact(work.MODERATE), targetHighWorkS: exact(work.HIGH),
    maxLowWorkS: workUpper.LOW, maxModerateWorkS: workUpper.MODERATE, maxHighWorkS: workUpper.HIGH,
    anchorSnapshotIds: [...anchors].sort(),
    additiveUpperS, additiveUpperM: hasUnknownDistance ? null : knownAdditiveUpperM,
  };
}

function effort(intended: Effort, instructionKey: string): Intensity {
  return { kind: 'EFFORT', low: intended === 'LOW', intended, instructionKey };
}

function timed(id: string, role: SegmentRole, seconds: number, intensity: Intensity): Segment {
  return { kind: 'SEGMENT', id, role, end: { by: 'TIME', seconds, maxMeters: null }, intensity, notesKey: null, optional: false };
}

type FamiliarWorkoutOptions = {
  id: string;
  reference: FamiliarWorkoutReference;
  availableSeconds: number;
  allowDemanding: boolean;
  easyPace?: PaceRange;
};

export function buildFamiliarWorkout({ id, reference, availableSeconds, allowDemanding, easyPace }: FamiliarWorkoutOptions): Workout | null {
  if (!validId(id) || !positive(availableSeconds) || !reference || typeof reference !== 'object' ||
      typeof allowDemanding !== 'boolean') return null;
  const { role } = reference;
  const templateVersion = '2.0.0';
  if (role === 'SUPPORT') {
    const { sport, durationSeconds } = reference;
    if (!wholeSeconds(durationSeconds) || durationSeconds > availableSeconds) return null;
    if (sport === 'STRENGTH') {
      if (!['UPPER', 'LOWER', 'FULL', 'CORE'].includes(reference.strengthFocus) ||
          (reference.routineLabel !== undefined && !['A', 'B'].includes(reference.routineLabel))) return null;
    } else if (!supportSports.includes(sport)) return null;
    const demanding = sport === 'STRENGTH' && ['LOWER', 'FULL'].includes(reference.strengthFocus);
    if (demanding && !allowDemanding) return null;
    const focus = sport === 'STRENGTH' ? reference.strengthFocus : undefined;
    const routineLabel = sport === 'STRENGTH' ? reference.routineLabel : undefined;
    return {
      id, role, sport, demanding,
      templateId: [sport, focus, routineLabel].filter(Boolean).join('.'), templateVersion,
      steps: [timed('main', 'WORK', durationSeconds,
        effort('LOW', sport === 'STRENGTH' ? 'FAMILIAR_STRENGTH_ROUTINE' : 'FAMILIAR_SUPPORT_EFFORT'))],
      strengthFocus: focus, routineLabel,
      maxSessionS: durationSeconds, maxSessionM: null,
      durationRangeS: [durationSeconds, durationSeconds], distanceRangeM: null, runningDistanceRangeM: null,
      targetLowWorkS: 0, targetModerateWorkS: 0, targetHighWorkS: 0,
      maxLowWorkS: 0, maxModerateWorkS: 0, maxHighWorkS: 0, anchorSnapshotIds: [],
    };
  }

  if (!Object.hasOwn(templateIds, role)) return null;
  const { warmupSeconds, cooldownSeconds, maxSessionM } = reference;
  if (![warmupSeconds, reference.workSeconds, cooldownSeconds].every(wholeSeconds) || !positive(maxSessionM)) return null;
  let workSeconds = reference.workSeconds;
  const demanding = role === 'TEMPO' || role === 'INTERVAL' || role === 'LONG';
  if (demanding && !allowDemanding) return null;
  const warmup = timed('warmup', 'WARMUP', warmupSeconds, effort('LOW', 'WARM_EASY'));
  const cooldown = timed('cooldown', 'COOLDOWN', cooldownSeconds, effort('LOW', 'COOL_EASY'));
  let main: Step;
  let totalWorkSeconds: number;
  if (role === 'INTERVAL') {
    const { repeats, recoverySeconds, omitFinalRecovery = false } = reference;
    if (!Number.isInteger(repeats) || repeats < 1 || repeats > 12 || !wholeSeconds(recoverySeconds) ||
      typeof omitFinalRecovery !== 'boolean') return null;
    main = { kind: 'REPEAT', id: 'repeats', count: repeats, omitFinalRecovery, children: [
      timed('work', 'WORK', workSeconds, effort('HIGH', 'FAMILIAR_INTERVAL_EFFORT')),
      timed('recovery', 'RECOVERY', recoverySeconds, effort('LOW', 'WALK_RECOVERY')),
    ] };
    totalWorkSeconds = repeats * workSeconds + (repeats - Number(omitFinalRecovery)) * recoverySeconds;
  } else {
    if (role === 'EASY' || role === 'RECOVERY') {
      const minimum = reference.minimumWorkSeconds ?? workSeconds;
      if (!wholeSeconds(minimum) || minimum > workSeconds) return null;
      workSeconds = Math.min(workSeconds, Math.floor(availableSeconds - warmupSeconds - cooldownSeconds));
      if (workSeconds < minimum) return null;
    }
    const tempo = role === 'TEMPO';
    const intensity = tempo ? effort('MODERATE', 'FAMILIAR_TEMPO_EFFORT')
      : easyPace?.fallbackEffort === 'LOW' ? easyPace : effort('LOW', 'EASY_TALK');
    main = timed('main', tempo ? 'WORK' : 'EASY', workSeconds, intensity);
    totalWorkSeconds = workSeconds;
  }
  const maxSessionS = warmupSeconds + totalWorkSeconds + cooldownSeconds;
  if (!wholeSeconds(maxSessionS) || maxSessionS > availableSeconds) return null;
  const steps = [warmup, main, cooldown];

  try {
    const { flattened: _flattened, additiveUpperS: _additiveUpperS, additiveUpperM: _additiveUpperM, ...dose } =
      compileWorkout({ steps, maxSessionS, maxSessionM });
    return {
      id, role, sport: 'RUN_OUTDOOR', steps, maxSessionS, maxSessionM, demanding,
      templateId: templateIds[role], templateVersion, ...dose,
    };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
