import { compileWorkout, flattenWorkout, type Workout } from '../../engine-core/src/workouts';
import { IntervalsError, isDay } from './contract';

export type IntervalsPlannedWorkout = { logicalSessionId: string; date: string; workout: Workout; title?: string };

const providerSport = {
  RUN_OUTDOOR: 'Run', BIKE_INDOOR: 'Ride', WALK: 'Walk', HIKE: 'Hike',
  POOL_SWIM: 'Swim', STRENGTH: 'WeightTraining', MOBILITY: null,
} as const satisfies Record<Workout['sport'], string | null>;

const runningTitles = {
  EASY: 'Easy run', RECOVERY: 'Recovery run', LONG: 'Long run', TEMPO: 'Tempo run', INTERVAL: 'Interval run',
} as const;

const cueByRole = { WARMUP: 'Warmup', WORK: 'Work', RECOVERY: 'Recovery', COOLDOWN: 'Cooldown', WALK: 'Walk', EASY: 'Easy' };
const effortText = { LOW: 'easy effort', MODERATE: 'moderate effort', HIGH: 'high effort', UNKNOWN: 'self-paced' };

function formatPace(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function positiveWhole(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

export function compileIntervalsWorkout(input: IntervalsPlannedWorkout) {
  try {
    const { logicalSessionId, date, workout } = input;
    if (typeof logicalSessionId !== 'string' || !/^[a-z0-9][a-z0-9:._/-]{0,119}$/i.test(logicalSessionId)
        || !isDay(date) || workout.templateVersion !== '2.0.0'
        || !Object.hasOwn(providerSport, workout.sport) || !positiveWhole(workout.maxSessionS)) {
      throw new IntervalsError('INVALID_INPUT');
    }
    const type = providerSport[workout.sport];
    const isRun = workout.sport === 'RUN_OUTDOOR';
    const title = isRun ? runningTitles[workout.role] : type;
    if (!type || !title) throw new IntervalsError('INVALID_INPUT');
    if (isRun) compileWorkout(workout);
    const segments = flattenWorkout(workout.steps);
    const capNotes = [`Session stop limits: ${workout.maxSessionS} seconds${isRun ? ` or ${workout.maxSessionM} meters, whichever comes first` : ''}.`];
    let supportSeconds = 0;
    const stepLines = segments.map(({ segment }, index) => {
      const { role, end, intensity, optional } = segment;
      if (optional || end.by === 'OPEN' || intensity.kind === 'OBSERVED_HR_RANGE') throw new IntervalsError('INVALID_INPUT');
      const endAmount = end.by === 'TIME' ? end.seconds : end.meters;
      if (!positiveWhole(endAmount) || (!isRun && end.by !== 'TIME')) throw new IntervalsError('INVALID_INPUT');
      if (end.by === 'TIME') supportSeconds += end.seconds;
      const secondaryCap = end.by === 'TIME' ? end.maxMeters : end.maxSeconds;
      const durationUnit = end.by === 'TIME' ? 's' : 'mtr';
      const capUnit = end.by === 'TIME' ? 'meters' : 'seconds';
      if (secondaryCap !== null) capNotes.push(`Step ${index + 1} also ends at ${secondaryCap} ${capUnit}.`);
      let cue = cueByRole[role];
      let target = '';
      if (intensity.kind === 'PACE_RANGE') {
        if (!isRun) throw new IntervalsError('INVALID_INPUT');
        // Round inward in seconds per kilometer to preserve the approved speed bounds.
        const faster = Math.ceil(1000 / intensity.maxSpeedMps);
        const slower = Math.floor(1000 / intensity.minSpeedMps);
        if (!positiveWhole(faster) || !positiveWhole(slower) || faster > slower) throw new IntervalsError('INVALID_INPUT');
        target = ` ${formatPace(faster)}${slower === faster ? '' : `-${formatPace(slower)}`}/km Pace`;
      } else {
        if (role === 'RECOVERY' && intensity.instructionKey === 'WALK_RECOVERY') cue = 'Walk recovery';
        if (role === 'RECOVERY' && ['STANDING_RECOVERY', 'REST'].includes(intensity.instructionKey)) cue = 'Standing recovery';
        cue += ` ${effortText[intensity.intended]}`;
        if (workout.sport === 'BIKE_INDOOR') target = ' freeride';
      }
      return `- ${cue} ${endAmount}${durationUnit}${target}`;
    });
    if (!isRun && supportSeconds > workout.maxSessionS) throw new IntervalsError('INVALID_INPUT');
    return {
      category: 'WORKOUT' as const,
      type,
      ...(workout.sport === 'BIKE_INDOOR' ? { indoor: true } : {}),
      start_date_local: `${date}T00:00:00`,
      external_id: `FORTH:${logicalSessionId}`,
      name: `FORTH ${input.title?.trim() || title}`,
      description: [...capNotes, '', ...stepLines].join('\n'),
    };
  } catch {
    throw new IntervalsError('INVALID_INPUT');
  }
}
