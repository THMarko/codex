import { canPerformExercise, type ExerciseEquipmentNeeds } from '../../user-sync/src/gymProfile';
import { gymSessionDay, orderedGymExercises } from '../../user-sync/src/gymAdjustment';
import { gymLoggedVolume, gymSetKey, gymSetType } from '../../user-sync/src/gymSet';
import { applyGymVolumeAdjustment, type MuscleGroup, type TrainingMode } from '../../user-sync/src/strengthSession';
import type { PlannedExercise, ProgramDay, ProgramMeasurement, StrengthGoal } from '../../user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../user-sync/src/workoutSession';

const groups: Record<MuscleGroup, readonly string[]> = {
  Chest: ['chest'], Back: ['lats', 'lower back', 'middle back', 'traps'], Shoulders: ['shoulders'],
  Biceps: ['biceps'], Triceps: ['triceps'], Forearms: ['forearms'],
  Legs: ['quadriceps', 'glutes', 'hamstrings', 'calves', 'abductors', 'adductors', 'tibialis'],
  Abs: ['abdominals', 'obliques'],
};
export type SessionExercise = ExerciseEquipmentNeeds & {
  id: string; name: string; type: string; primaryMuscles: string[]; secondaryMuscles: string[]; measurement: ProgramMeasurement;
};

export function exerciseGroups(exercise: Pick<SessionExercise, 'primaryMuscles' | 'secondaryMuscles'>, primaryOnly = false) {
  const muscles = primaryOnly ? exercise.primaryMuscles : [...exercise.primaryMuscles, ...exercise.secondaryMuscles];
  return (Object.keys(groups) as MuscleGroup[]).filter(group => groups[group].some(muscle => muscles.includes(muscle)));
}

export function sessionAlternatives(catalog: readonly SessionExercise[], groups: readonly MuscleGroup[], available: ReadonlySet<string>,
  original?: SessionExercise, preferredId?: string) {
  if (!groups.length) return [];
  const target = new Set(groups);
  const coverage = (item: SessionExercise) => exerciseGroups(item, true).filter(group => target.has(group)).length;
  return catalog.filter(item => item.type === 'Strength' && canPerformExercise(item, available) && coverage(item) > 0)
    .sort((a, b) => Number(b.id === preferredId) - Number(a.id === preferredId) || coverage(b) - coverage(a)
      || Number(b.measurement === original?.measurement) - Number(a.measurement === original?.measurement)
      || Number(a.equipment === 'Bodyweight') - Number(b.equipment === 'Bodyweight') || a.id.localeCompare(b.id));
}

export function recordedExerciseOrder(draft: WorkoutDraft) {
  const snapshot=draft.gymWorkout;
  const prescription=snapshot && (applyGymVolumeAdjustment(snapshot.day,snapshot.training?.engine?.adaptation) ?? snapshot.day);
  const day = prescription && gymSessionDay(prescription, draft.gymAdjustments?.added);
  return day ? orderedGymExercises(day, draft.gymAdjustments?.order) : [];
}

export function strengthSessionStats(draft: WorkoutDraft) {
  const actual = draft.gymSets ?? [];
  const skipped = new Set(draft.gymAdjustments?.skippedExercises ?? []);
  const exercises = recordedExerciseOrder(draft).map(exercise => {
    const sets = actual.filter(set => set.exerciseId === exercise.id);
    const keys = new Set(sets.map(gymSetKey));
    const planned = draft.gymWorkout?.training?.mode === 'Free' ? [] : exercise.sets.flatMap(group =>
      Array.from({ length: group.count }, (_, index) => gymSetKey({ exerciseId: exercise.id, groupId: group.id, number: index + 1 })));
    const done = planned.filter(key => keys.has(key)).length;
    const volume = sets.reduce((sum, set) => sum + gymLoggedVolume(set, set.replacement?.measurement ?? exercise.measurement), 0);
    const measured = sets.some(set => ['Weight + reps', 'Reps'].includes(set.replacement?.measurement ?? exercise.measurement) &&
      (set.loadKg !== undefined && set.value !== null || set.parts?.some(part => part.loadKg !== undefined)));
    return { exercise, sets, planned: planned.length, done, completed: planned.length ? done === planned.length : sets.length > 0,
      skipped: skipped.has(exercise.id), volume: measured ? volume : null };
  });
  return { exercises, logged: actual.length, planned: exercises.reduce((sum, row) => sum + row.planned, 0),
    plannedDone: exercises.reduce((sum, row) => sum + row.done, 0), done: exercises.filter(row => row.completed).length,
    incomplete: exercises.filter(row => row.planned > 0 && !row.completed).length,
    volume: exercises.some(row => row.volume !== null) ? exercises.reduce((sum, row) => sum + (row.volume ?? 0), 0) : null };
}

export function strengthRecommendation(history: readonly WorkoutDraft[], gymId: string, exerciseId: string, measurement: ProgramMeasurement) {
  if (measurement !== 'Weight + reps') return undefined;
  const sessions = [...history].filter(draft => draft.status === 'completed' && draft.gymWorkout?.gym?.id === gymId)
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
  const evidence: { load: number; reps: number; difficulty?: number }[] = [];
  const days = new Set<string>();
  for (const session of sessions) {
    const date = session.startedAt.slice(0, 10);
    if (days.has(date)) continue;
    const exercises = recordedExerciseOrder(session);
    const comparable = (session.gymSets ?? []).find(set => !set.parts?.length && set.loadKg !== undefined && set.value !== null &&
      exercises.some(item => {
        const performed = set.replacement ?? item;
        return item.id === set.exerciseId && performed.exerciseId === exerciseId && performed.measurement === measurement &&
          item.sets.some(group => group.id === set.groupId && gymSetType(group, set) === 'Working');
      }));
    if (comparable?.loadKg === undefined || comparable.value === null) continue;
    evidence.push({ load: comparable.loadKg, reps: comparable.value, difficulty: session.strengthResult?.difficulty });
    days.add(date);
    if (evidence.length === 2) break;
  }
  if (evidence.length < 2) return undefined;
  const [latest, earlier] = evidence;
  const hard = evidence.every(item => (item.difficulty ?? 0) >= 4);
  return { kg: Math.min(latest.load, earlier.load), reps: Math.max(1, Math.min(latest.reps, earlier.reps) - Number(hard)) };
}

const groupExercise: Partial<Record<MuscleGroup, string>> = {
  Chest: 'push-up', Back: 'machine-neutral-row', Shoulders: 'standing-dumbbell-overhead-press', Biceps: 'dumbbell-curl',
  Triceps: 'cable-bar-pushdown', Forearms: 'plate-pinch', Legs: 'bodyweight-squat', Abs: 'front-plank-on-elbows',
};

export function generateSession(input: {
  id: string; name: string; muscles: readonly MuscleGroup[]; mode: TrainingMode; goal: StrengthGoal; gymId: string;
  available: ReadonlySet<string>; catalog: readonly SessionExercise[]; history: readonly WorkoutDraft[];
}, makeId: () => string): { day: ProgramDay; unavailable: MuscleGroup[] } {
  const day: ProgramDay = { id: input.id, name: input.name, exercises: [] };
  if (input.mode === 'Free' || input.mode === 'Manual') return { day, unavailable: [] };
  const unavailable: MuscleGroup[] = [];
  const used = new Set<string>();
  for (const muscle of input.muscles) {
    const preferred = groupExercise[muscle];
    const candidate = sessionAlternatives(input.catalog, [muscle], input.available, undefined, preferred && 'talktofit:' + preferred)
      .find(item => !used.has(item.id));
    if (!candidate) { unavailable.push(muscle); continue; }
    used.add(candidate.id);
    const suggestion = input.mode === 'AI Assisted' ? strengthRecommendation(input.history, input.gymId, candidate.id, candidate.measurement) : undefined;
    const measured = candidate.measurement === 'Duration' || candidate.measurement === 'Distance';
    const reps = input.goal === 'Build strength' ? 6 : input.goal === 'Muscular endurance' ? 12 : 8;
    day.exercises.push({
      id: makeId(), exerciseId: candidate.id, name: candidate.name, equipment: candidate.equipment, measurement: candidate.measurement,
      priority: 'Primary', sets: [{ id: makeId(), type: 'Working', count: 2, minimum: measured ? 20 : suggestion?.reps ?? reps,
        restSeconds: 0, ...(suggestion ? { loadKg: suggestion.kg } : {}) }],
    } satisfies PlannedExercise);
  }
  return { day, unavailable };
}

export function compareStrengthSession(draft: WorkoutDraft, history: readonly WorkoutDraft[]) {
  const now = strengthSessionStats(draft);
  if (now.incomplete || now.volume === null || !draft.gymWorkout?.gym || !now.logged) return undefined;
  const signature = (workout: WorkoutDraft) => JSON.stringify(strengthSessionStats(workout).exercises.map(row =>
    [row.exercise.exerciseId, row.exercise.equipment, row.exercise.measurement, row.sets.length,
      row.sets.map(set => set.replacement?.exerciseId ?? '')]));
  const routine = signature(draft);
  for (const prior of [...history].sort((a,b) => b.startedAt.localeCompare(a.startedAt))) {
    if (prior.id === draft.id || prior.status !== 'completed' || prior.startedAt >= draft.startedAt ||
      prior.gymWorkout?.gym?.id !== draft.gymWorkout.gym.id || signature(prior) !== routine) continue;
    const earlier = strengthSessionStats(prior);
    if (earlier.incomplete || earlier.volume === null || earlier.volume <= 0) continue;
    return { previous: earlier.volume, current: now.volume, percent: Math.round(100 * (now.volume - earlier.volume) / earlier.volume) };
  }
}

export function strengthFocusGroups(focus?: 'UPPER' | 'LOWER' | 'FULL' | 'CORE'): MuscleGroup[] {
  if (focus === 'CORE') return ['Abs'];
  if (focus === 'LOWER') return ['Legs'];
  if (focus === 'UPPER') return ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Forearms'];
  return ['Chest', 'Back', 'Shoulders', 'Legs', 'Abs'];
}

export function strengthRecoveryConflict(session: {
  day: string; sport: string; muscles: readonly MuscleGroup[]; demanding: boolean;
}, work: { day: string; muscles: readonly MuscleGroup[]; hard: boolean }) {
  const days = (Date.parse(session.day) - Date.parse(work.day)) / 86_400_000;
  if (days < 0 || days > (work.hard ? 2 : 1)) return false;
  return session.sport === 'STRENGTH' && session.muscles.some(muscle => work.muscles.includes(muscle))
    || session.sport === 'RUN_OUTDOOR' && session.demanding && work.muscles.includes('Legs');
}
