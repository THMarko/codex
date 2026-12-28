import { isRevision, uuid } from './contract';
import type { TrainingPreferences } from './trainingPreferences';
import { parseProgramDraft, type ProgramDay } from './strengthProgram';
import { gymAddedExercises, gymAdjustment, gymAdjustments, gymSessionDay, type GymAddedExercise, type GymAdjustment, type GymAdjustments } from './gymAdjustment';
import { completedGymExercises, gymSet, gymSetKey, maxGymSets, type GymExerciseCompletion, type GymSet } from './gymSet';

export type GymWorkout = {
  programId: string;
  programRevision: number;
  programName: string;
  rotationRevision?: number;
  day: ProgramDay;
  gym: { id: string; name: string } | null;
};

export type SessionStatus = 'active' | 'completed' | 'abandoned';
export type GymFinishOutcome = 'advanced' | 'partial' | 'rotation_changed' | 'unlinked';
export type WorkoutDraft = {
  id: string;
  status: SessionStatus;
  startedAt: string;
  finishedAt: string | null;
  timeZone: string;
  title: string;
  notes: string;
  gymWorkout?: GymWorkout;
  gymSets?: GymSet[];
  gymCompleted?: string[];
  gymAdjustments?: GymAdjustments;
  gymFinish?: GymFinishOutcome;
};
export type WorkoutSession = WorkoutDraft & { revision: number; localDate: string };
export type WorkoutOperation = { id: string; deviceId: string; baseRevision: number; draft: WorkoutDraft;
  actualSet?: GymSet; correctSet?: true; exerciseCompletion?: GymExerciseCompletion; adjustment?: GymAdjustment };
export type GymWorkoutChange = Pick<WorkoutOperation, 'actualSet' | 'correctSet' | 'exerciseCompletion' | 'adjustment'>;
export type WorkoutConflict = {
  status: 'review';
  reason: 'revision' | 'immutable' | 'active_session';
  session: WorkoutSession | null;
};
export type WorkoutSyncResult = { status: 'applied'; session: WorkoutSession } | WorkoutConflict;

export function timeZoneName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 100 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return null;
  try {
    return Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch { return null; }
}

export function workoutDraft(value: unknown): WorkoutDraft | null {
  if (!value || typeof value !== 'object') return null;
  const { id, status, startedAt, finishedAt, timeZone, title, notes, gymWorkout, gymSets, gymCompleted, gymFinish, gymAdjustments: adjustments } = value as Partial<WorkoutDraft>;
  const zone = timeZoneName(timeZone);
  if (typeof id !== 'string' || !uuid.test(id) || !zone
    || (status !== 'active' && status !== 'completed' && status !== 'abandoned')
    || !isTimestamp(startedAt) || (status === 'active' ? finishedAt !== null : !isTimestamp(finishedAt))
    || (finishedAt !== null && finishedAt !== undefined && finishedAt < startedAt)
    || typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 100
    || typeof notes !== 'string' || notes.length > 2000) return null;
  const base = { id: id.toLowerCase(), status, startedAt, finishedAt: finishedAt ?? null, timeZone: zone, title: title.trim(), notes };
  if (gymWorkout === undefined) return gymSets === undefined && gymCompleted === undefined && gymFinish === undefined && adjustments === undefined ? base : null;
  if (!gymWorkout || typeof gymWorkout.programId !== 'string' || !uuid.test(gymWorkout.programId) ||
    !isRevision(gymWorkout.programRevision) || gymWorkout.programRevision === 0 || gymWorkout.programRevision > 2147483647 ||
    (gymWorkout.rotationRevision !== undefined && (!isRevision(gymWorkout.rotationRevision) ||
      gymWorkout.rotationRevision === 0 || gymWorkout.rotationRevision > 2147483647)) ||
    (gymFinish !== undefined && (status !== 'completed' || !['advanced', 'partial', 'rotation_changed', 'unlinked'].includes(gymFinish))) ||
    (gymWorkout.gym !== null && (typeof gymWorkout.gym?.id !== 'string' || !uuid.test(gymWorkout.gym.id)
      || typeof gymWorkout.gym.name !== 'string' || !gymWorkout.gym.name.trim() || gymWorkout.gym.name.trim().length > 80))) return null;
  try {
    const plan = parseProgramDraft({ name: gymWorkout.programName, days: [gymWorkout.day] });
    const day = plan.days[0];
    const added = gymAddedExercises(day, adjustments?.added);
    if (!added) return null;
    const sessionDay = gymSessionDay(day, added);
    if (gymSets !== undefined && (!Array.isArray(gymSets) || gymSets.length > maxGymSets)) return null;
    if (gymCompleted !== undefined && (!Array.isArray(gymCompleted) || gymCompleted.length > sessionDay.exercises.length)) return null;
    const completed = completedGymExercises(sessionDay, gymCompleted ?? []);
    if (completed.length !== (gymCompleted?.length ?? 0)) return null;
    const actual: GymSet[] = [];
    const seen = new Set<string>();
    for (const value of gymSets ?? []) {
      const set = gymSet(sessionDay, value, startedAt);
      if (!set || seen.has(gymSetKey(set))) return null;
      seen.add(gymSetKey(set));
      actual.push(set);
    }
    const edited = adjustments === undefined ? undefined : gymAdjustments(day, adjustments, actual);
    if (edited === null) return null;
    return { ...base, gymWorkout: { programId: gymWorkout.programId.toLowerCase(), programRevision: gymWorkout.programRevision,
      programName: plan.name, day,
      ...(gymWorkout.rotationRevision === undefined ? {} : { rotationRevision: gymWorkout.rotationRevision }),
      gym: gymWorkout.gym ? { id: gymWorkout.gym.id.toLowerCase(), name: gymWorkout.gym.name.trim() } : null },
      ...(actual.length ? { gymSets: actual } : {}), ...(completed.length ? { gymCompleted: completed } : {}),
      ...(edited && (edited.skipped.length || Object.keys(edited.swaps).length || edited.order || edited.added) ? { gymAdjustments: edited } : {}),
      ...(gymFinish ? { gymFinish } : {}) };
  } catch { return null; }
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value && value >= '0001-01-01';
}

export function workoutOperation(value: unknown, added?: readonly GymAddedExercise[]): WorkoutOperation | null {
  if (!value || typeof value !== 'object') return null;
  const { id, deviceId, baseRevision, draft, actualSet, exerciseCompletion, correctSet, adjustment } = value as Partial<WorkoutOperation>;
  const parsed = workoutDraft(draft);
  if (typeof id !== 'string' || !uuid.test(id) || typeof deviceId !== 'string' || !uuid.test(deviceId)
    || !isRevision(baseRevision) || baseRevision >= 2_147_483_647 || !parsed || parsed.gymSets || parsed.gymCompleted || parsed.gymFinish || parsed.gymAdjustments
    || (parsed.gymWorkout && parsed.status === 'completed' && baseRevision === 0)) return null;
  const sessionDay = parsed.gymWorkout && gymSessionDay(parsed.gymWorkout.day, added);
  const set = actualSet === undefined ? undefined : (sessionDay && parsed.status === 'active' && baseRevision > 0
    ? gymSet(sessionDay, actualSet, parsed.startedAt) : null);
  if (set === null || (correctSet !== undefined && (correctSet !== true || !set))) return null;
  if (exerciseCompletion !== undefined && (!exerciseCompletion || set || parsed.status !== 'active' || baseRevision === 0
    || typeof exerciseCompletion.completed !== 'boolean'
    || !sessionDay?.exercises.some(exercise => exercise.id === exerciseCompletion.exerciseId))) return null;
  const edited = adjustment === undefined ? undefined : (!set && !exerciseCompletion && parsed.status === 'active'
    && baseRevision > 0 && sessionDay ? gymAdjustment(sessionDay, adjustment, added !== undefined) : null);
  if (edited === null) return null;
  return { id: id.toLowerCase(), deviceId: deviceId.toLowerCase(), baseRevision, draft: parsed, ...(set ? { actualSet: set } : {}),
    ...(correctSet ? { correctSet: true } : {}), ...(edited ? { adjustment: edited } : {}),
    ...(exerciseCompletion ? { exerciseCompletion: { exerciseId: exerciseCompletion.exerciseId, completed: exerciseCompletion.completed } } : {}) };
}

export type AccountPreferences = { timeZone: string; revision: number; training?: TrainingPreferences | null };
