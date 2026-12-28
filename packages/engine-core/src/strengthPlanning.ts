import { compareText, dayNumber, isoWeekday, localDate, utcTime } from './dates';
import { evaluateRecovery, type GuardInput } from './recovery';
import { schedule, type FixedSession } from './scheduler';
import type { GymSet } from '../../user-sync/src/gymSet';
import {
  parseProgramDraft, type PlannedExercise, type ProgramDraft, type StrengthGoal, type StrengthSplit,
} from '../../user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';
import { gymSessionDay } from '../../user-sync/src/gymAdjustment';

export const strengthPlannerVersion = 'strength-plan-1';
export type StrengthCourseExercise = Pick<PlannedExercise, 'exerciseId' | 'name' | 'equipment' | 'measurement'> & { primaryMuscles?: readonly string[] };
type Movement = 'squat' | 'hinge' | 'push' | 'pull' | 'press' | 'pulldown' | 'core';

const families: Record<Movement, readonly string[]> = {
  squat: ['Bodyweight_Squat', 'Dumbbell_Squat', 'Goblet_Squat', 'Leg_Press', 'Barbell_Squat'],
  hinge: ['Butt_Lift_Bridge', 'Single_Leg_Glute_Bridge', 'Stiff-Legged_Dumbbell_Deadlift', 'Romanian_Deadlift', 'Barbell_Glute_Bridge'],
  push: ['Pushups', 'Dumbbell_Bench_Press', 'Machine_Bench_Press', 'Barbell_Bench_Press_-_Medium_Grip'],
  pull: ['One-Arm_Dumbbell_Row', 'Bent_Over_Two-Dumbbell_Row', 'Seated_Cable_Rows', 'Bent_Over_Barbell_Row'],
  press: ['Standing_Dumbbell_Press', 'Dumbbell_Shoulder_Press'],
  pulldown: ['Wide-Grip_Lat_Pulldown', 'Close-Grip_Front_Lat_Pulldown'],
  core: ['Dead_Bug', 'Plank', 'Bent-Knee_Hip_Raise'],
};

const splits: Record<StrengthSplit, readonly { name: string; movements: readonly Movement[] }[]> = {
  'Full body': [
    { name: 'Full body A', movements: ['squat', 'push', 'pull', 'hinge', 'core'] },
    { name: 'Full body B', movements: ['hinge', 'pull', 'press', 'squat', 'core'] },
  ],
  'Upper / Lower': [
    { name: 'Upper', movements: ['push', 'pull', 'press', 'pulldown', 'core'] },
    { name: 'Lower', movements: ['squat', 'hinge', 'core'] },
  ],
  'Push / Pull / Legs': [
    { name: 'Push', movements: ['push', 'press', 'core'] },
    { name: 'Pull', movements: ['pull', 'pulldown'] },
    { name: 'Legs', movements: ['squat', 'hinge', 'core'] },
  ],
};

const targetByGoal: Record<StrengthGoal, { min: number; max: number; rest: number }> = {
  'Build muscle': { min: 8, max: 12, rest: 90 },
  'Build strength': { min: 6, max: 8, rest: 150 },
  'Muscular endurance': { min: 12, max: 15, rest: 60 },
  'Athletic performance': { min: 8, max: 10, rest: 120 },
  'Personal record': { min: 6, max: 8, rest: 150 },
};

export type StrengthPlanningInput = {
  name: string; split: StrengthSplit; primaryGoal: StrengthGoal; secondaryGoals: readonly StrengthGoal[];
  experience: 'New to the gym' | 'Some experience' | 'Experienced' | null;
  catalog: readonly StrengthCourseExercise[]; equipment: readonly string[]; gymId?: string;
  workouts: readonly WorkoutDraft[]; recovery: GuardInput;
  exerciseGoals?: readonly { exerciseId: string; accessories: readonly string[] }[];
  recoveryPlanning?: boolean;
  availability: readonly { weekday: number; minutes?: number }[];
  danceDates: readonly string[]; blockedDates?: readonly string[]; fixed: readonly FixedSession[];
};

export type StrengthPlanReview = {
  draft: ProgramDraft | null;
  readiness: ReturnType<typeof evaluateRecovery>;
  evidenceCount: number;
  reducedForRecentLoad?: true;
  estimatedWorkSets: number;
  weightSources: { exercise: string; kg: number; dates: string[] }[];
  missingMovements: { day: string; movement: Movement }[];
  firstDayHint?: string;
  scheduling: 'NO_AVAILABILITY' | 'NO_FIT' | 'PREVIEW';
};

function matchingLoad(set: GymSet, groups: Set<string>, minimum: number) {
  return groups.has(set.groupId) && !set.extra && !set.parts && !set.supersetWith &&
    (set.type === undefined || set.type === 'Working') && set.value >= minimum ? set.loadKg : undefined;
}

function observedWeight(input: StrengthPlanningInput, exercise: StrengthCourseExercise, minimum: number, history: readonly WorkoutDraft[]) {
  if (exercise.equipment !== 'Barbell' || exercise.measurement !== 'Weight + reps' || !input.gymId) return undefined;
  const dates = new Map<string, number>();
  for (const workout of history) {
    const snapshot = workout.gymWorkout;
    if (snapshot?.gym?.id !== input.gymId) continue;
    const day = gymSessionDay(snapshot.day, workout.gymAdjustments?.added);
    for (const trainingExercise of day.exercises) {
      if (trainingExercise.exerciseId !== exercise.exerciseId || trainingExercise.equipment !== exercise.equipment
        || trainingExercise.measurement !== exercise.measurement) continue;
      const groups = new Set(trainingExercise.sets.filter(group => group.count > 0 && group.type === 'Working').map(group => group.id));
      for (const set of workout.gymSets ?? []) {
        if (set.exerciseId !== trainingExercise.id || set.replacement) continue;
        const load = matchingLoad(set, groups, minimum);
        if (load === undefined || load <= 0) continue;
        const date = new Intl.DateTimeFormat('sv-SE', { timeZone: workout.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
          .format(new Date(workout.startedAt));
        dates.set(date, Math.max(dates.get(date) ?? 0, load));
      }
    }
  }
  const two = [...dates.entries()].sort(([left], [right]) => compareText(right, left)).slice(0, 2);
  if (two.length < 2) return undefined;
  return { exercise: exercise.name, kg: Math.min(...two.map(([, kg]) => kg)), dates: two.map(([date]) => date) };
}

function firstWorkoutDate(input: StrengthPlanningInput, day: ProgramDraft['days'][number], lowerStrength: boolean) {
  if (!input.availability.length) return { scheduling: 'NO_AVAILABILITY' as const };
  const first = dayNumber(input.recovery.localToday) + 1;
  const last = first + 13;
  const estimatedS = day.exercises.reduce((total, item) =>
    total + item.sets.reduce((sum, group) => sum + group.count * (45 + (group.restSeconds ?? 0)), 0), 0);
  const availability = Array.from({ length: 14 }, (_, offset) => {
    const point = first + offset;
    const slot = input.availability.find(option => option.weekday === isoWeekday(point));
    return { date: localDate(point), availableS: slot ? (slot.minutes === undefined ? 86_400 : slot.minutes * 60) : 0 };
  });
  const fit = schedule({
    startDate: localDate(first), endDate: localDate(last), availability, blockedDates: input.blockedDates,
    danceDates: input.danceDates, fixed: input.fixed, caps: { rolling: {} },
    roles: [{ id: 'first-strength-workout', candidates: [{ id: day.id, lowerStrength, demanding: lowerStrength, dose: { totalS: estimatedS } }] }],
  }).sessions[0]?.date;
  return fit ? { firstDayHint: fit, scheduling: 'PREVIEW' as const } : { scheduling: 'NO_FIT' as const };
}

export function generateStrengthPlan(input: StrengthPlanningInput, newId: () => string): StrengthPlanReview {
  const readiness = evaluateRecovery(input.recovery);
  const cutoff = utcTime(input.recovery.cutoff);
  const history = input.workouts.filter(workout => workout.status === 'completed' && !!workout.gymFinish &&
    !!workout.finishedAt && Date.parse(workout.finishedAt) <= cutoff &&
    Date.parse(workout.finishedAt) >= cutoff - 45 * 86_400_000);
  const evidenceCount = new Set(history.map(workout => workout.id)).size;
  const base = { readiness, evidenceCount, estimatedWorkSets: 0, weightSources: [], missingMovements: [] };
  if (readiness.state === 'STOP_REVIEW') return { ...base, draft: null, scheduling: 'NO_FIT' };

  const equipment = new Set(input.equipment);
  const prefersKnownEquipment = equipment.size > 0 && input.experience !== null && input.experience !== 'New to the gym';
  const known = new Map(input.catalog.map(exercise => [exercise.exerciseId, exercise]));
  const weights = new Map<string, StrengthPlanReview['weightSources'][number]>();
  const missing: StrengthPlanReview['missingMovements'] = [];
  const seen = new Set<string>();
  const busyTrainingWeek = input.recoveryPlanning !== false && new Set(input.fixed.filter(item => item.actual && item.demanding &&
    dayNumber(item.date) >= dayNumber(input.recovery.localToday) - 6 && item.date <= input.recovery.localToday).map(item => item.date)).size >= 2;
  const cautious = input.recoveryPlanning !== false && readiness.state === 'CAUTION';
  const totalSets = cautious || busyTrainingWeek ? 1 : input.experience === 'Experienced' && evidenceCount >= 4
    && readiness.state === 'NO_EXTRA_CAUTION' ? 3 : 2;
  const preset = targetByGoal[input.primaryGoal];
  const supportingGoals = [...new Set(input.secondaryGoals)].filter(goal => goal !== input.primaryGoal);
  const aim = new Set(input.exerciseGoals?.map(goal => goal.exerciseId));
  const accessories = [...new Set(input.exerciseGoals?.flatMap(goal => goal.accessories) ?? [])];
  const equipped = (exercise: StrengthCourseExercise) => exercise.equipment === 'Bodyweight' || equipment.has(exercise.equipment);
  const reviewCandidates = (ids: Iterable<string>, baseExercise: StrengthCourseExercise) => [...ids].flatMap(id => {
    const exercise = known.get(id);
    return exercise && equipped(exercise) && exercise.measurement === baseExercise.measurement
      && exercise.primaryMuscles?.[0] && exercise.primaryMuscles[0] === baseExercise.primaryMuscles?.[0]
      ? [exercise] : [];
  });
  let accessoryIndex = 0;
  const days = splits[input.split].map(({ name, movements }) => {
    const exercises: PlannedExercise[] = [];
    for (const movement of movements) {
      const candidates = families[movement].flatMap(id => {
        const candidate = known.get('free-exercise-db:' + id);
        return candidate && (candidate.equipment === 'Bodyweight' || equipment.has(candidate.equipment)) ? [candidate] : [];
      });
      const ranked = candidates.sort((left, right) => Number(aim.has(right.exerciseId)) - Number(aim.has(left.exerciseId))
        || Number(seen.has(left.exerciseId)) - Number(seen.has(right.exerciseId)) ||
        (Number(left.equipment === 'Bodyweight') - Number(right.equipment === 'Bodyweight')) * (prefersKnownEquipment ? 1 : -1));
      // Keep a horizontal press when a vertical press cannot be equipped.
      const baseExercise = ranked[0] ?? (movement === 'press' && !movements.includes('push') ? known.get('free-exercise-db:Pushups') : undefined);
      if (!baseExercise) { missing.push({ day: name, movement }); continue; }
      const primary = exercises.length < 2;
      const exercise = [...reviewCandidates(aim, baseExercise), ...(!primary ? reviewCandidates(accessories, baseExercise) : [])]
        .find(item => !exercises.some(entry => entry.exerciseId === item.exerciseId)) ?? baseExercise;
      seen.add(exercise.exerciseId);
      const target = primary || !supportingGoals.length ? preset : targetByGoal[supportingGoals[accessoryIndex++ % supportingGoals.length]];
      const timed = exercise.measurement === 'Duration' || exercise.measurement === 'Distance';
      const minimum = timed ? 20 : target.min;
      const evidence = cautious || busyTrainingWeek ? undefined : observedWeight(input, exercise, minimum, history);
      if (evidence) weights.set(exercise.exerciseId, evidence);
      exercises.push({
        exerciseId: exercise.exerciseId, name: exercise.name, equipment: exercise.equipment, measurement: exercise.measurement,
        id: newId(), priority: primary ? 'Primary' : 'Accessory',
        sets: [{ id: newId(), type: 'Working', count: totalSets, minimum, ...(!timed ? { maximum: target.max } : {}),
          ...(evidence ? { loadKg: evidence.kg } : {}), restSeconds: timed ? 60 : target.rest }],
      });
    }
    return { id: newId(), name, exercises };
  });
  if (days.some(day => day.exercises.length === 0)) {
    return { ...base, draft: null, missingMovements: missing, scheduling: 'NO_FIT' };
  }
  const draft = parseProgramDraft({ name: input.name, days, generation: {
    version: strengthPlannerVersion, generatedAt: new Date(cutoff).toISOString(),
    goals: [...new Set([input.primaryGoal, ...input.secondaryGoals])], split: input.split,
  } });
  return {
    ...base, draft, ...(busyTrainingWeek ? { reducedForRecentLoad: true as const } : {}), weightSources: [...weights.values()], missingMovements: missing,
    estimatedWorkSets: days.reduce((total, day) => total + day.exercises.length * totalSets, 0),
    ...firstWorkoutDate(input, days[0], splits[input.split][0].movements.some(movement => movement === 'squat' || movement === 'hinge')),
  };
}
