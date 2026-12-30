import { applyGymVolumeAdjustment, readStrengthResult, readStrengthSetup, type StrengthResult, type StrengthSetup } from './strengthSession';
import { isRevision, uuid } from './contract';
import { readGymScales, type GymMachineScale } from './gymProfile';
import type { TrainingPreferences } from './trainingPreferences';
import { parseProgramDraft, type ProgramDay } from './strengthProgram';
import { gymAddedExercises, gymAdjustment, gymAdjustments, gymSessionDay, gymSlot, type GymSlot, type GymAddedExercise, type GymAdjustment, type GymAdjustments } from './gymAdjustment';
import { completedGymExercises, gymSet, gymSetKey, gymSetLinksAreValid, maxGymSets, type GymExerciseCompletion, type GymSet } from './gymSet';

export const freestyleWorkoutTitle = 'Freestyle workout';

export const gymCheckInFields = ['energy', 'soreness', 'fatigue'] as const;
export type GymCheckIn = Partial<Record<typeof gymCheckInFields[number], number>>;
export type ScheduledWorkout = { entryId: string; date: string; sport: string; planRevision?: string; minimumDurationS?: number };

export function timedWorkout(draft: WorkoutDraft) {
  return draft.gymWorkout?.mode === 'scheduled' && draft.gymWorkout.schedule.sport !== 'Strength training';
}

export type GymWorkoutSource = { day: ProgramDay } & (
  | { mode?: 'alternative'; programId: string; programRevision: number; programName: string; rotationRevision?: number }
  | { mode: 'template'; templateId: string; templateRevision: string; templateName: string }
  | { mode: 'scheduled'; schedule: ScheduledWorkout }
  | { mode: 'custom' }
  | { mode: 'freestyle'; programId?: never; programRevision?: never; programName?: never; rotationRevision?: never }
);
export type WorkoutGym = { id: string; name: string; equipment?: string[]; complete?: boolean; machineScales?:GymMachineScale[] };
export type GymWorkout = GymWorkoutSource & { gym: WorkoutGym | null; checkIn?: GymCheckIn; training?: StrengthSetup };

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
  strengthResult?: StrengthResult;
};
export type WorkoutSession = WorkoutDraft & { revision: number; localDate: string };
export type WorkoutOperation = { id: string; deviceId: string; baseRevision: number; draft: WorkoutDraft;
  actualSet?: GymSet; undoSet?: GymSlot; correctSet?: true; exerciseCompletion?: GymExerciseCompletion; adjustment?: GymAdjustment };
export type GymWorkoutChange = Pick<WorkoutOperation, 'actualSet' | 'correctSet' | 'undoSet' | 'exerciseCompletion' | 'adjustment'>;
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

function gymWorkoutSnapshot(value: GymWorkout, sessionId: string): GymWorkout | null {
  if (!value || (value.gym !== null && (typeof value.gym?.id !== 'string' || !uuid.test(value.gym.id)
    || typeof value.gym.name !== 'string' || !value.gym.name.trim() || value.gym.name.trim().length > 80))) return null;
  const equipment = value.gym?.equipment;
  if (equipment !== undefined && (!Array.isArray(equipment) || equipment.length > 50 ||
    !equipment.every(item => typeof item === 'string' && item.trim() && item.length <= 80))) return null;
  if (value.gym?.complete !== undefined && typeof value.gym.complete !== 'boolean') return null;
  const scales=value.gym?.machineScales===undefined ? undefined : readGymScales(value.gym.machineScales,equipment ?? []);
  if (scales===null) return null;
  const gym = value.gym ? { id: value.gym.id.toLowerCase(), name: value.gym.name.trim(),
    ...(scales?.length ? {machineScales:scales} : {}),
    ...(equipment ? { equipment: [...new Set(equipment)] } : {}), ...(value.gym.complete === undefined ? {} : { complete: value.gym.complete }) } : null;
  const checkIn: GymCheckIn = {};
  if (value.checkIn !== undefined) {
    if (!value.checkIn || typeof value.checkIn !== 'object' || Array.isArray(value.checkIn) ||
      Object.keys(value.checkIn).some(field => !gymCheckInFields.some(known => field === known))) return null;
    for (const field of gymCheckInFields) {
      const score = value.checkIn[field];
      if (score === undefined) continue;
      if (!Number.isInteger(score) || score < 1 || score > 5) return null;
      checkIn[field] = score;
    }
  }
  const training = value.training === undefined ? undefined : readStrengthSetup(value.training);
  if (training === null || training && (!gym || value.mode === 'scheduled' && value.schedule?.sport !== 'Strength training')) return null;
  const adaptation=training?.engine?.adaptation;
  if (adaptation && (value.mode!==undefined || !value.rotationRevision || !applyGymVolumeAdjustment(value.day,adaptation))) return null;
  const context = { gym, ...(Object.keys(checkIn).length ? { checkIn } : {}), ...(training ? { training } : {}) };
  function sessionDay(day: ProgramDay) {
    return day.exercises.length ? parseProgramDraft({ name: day.name, days: [day] }).days[0]
      : { id: sessionId, name: day.name, exercises: [] };
  }
  if (value.mode === 'custom') {
    if (!training || value.day?.id !== sessionId || typeof value.day.name !== 'string' || !value.day.name.trim()
      || value.day.name.length > 80 || !Array.isArray(value.day.exercises)) return null;
    return { mode: 'custom', day: sessionDay(value.day), ...context };
  }
  if (value.mode === 'template') {
    if (typeof value.templateId !== 'string' || !uuid.test(value.templateId)
      || typeof value.templateRevision !== 'string' || !uuid.test(value.templateRevision)) return null;
    const plan = parseProgramDraft({ name: value.templateName, days: [value.day] });
    return { mode: 'template', templateId: value.templateId.toLowerCase(), templateRevision: value.templateRevision.toLowerCase(),
      templateName: plan.name, day: plan.days[0], ...context };
  }
  if (value.mode === 'scheduled') {
    const schedule = value.schedule;
    if ('programId' in value || 'rotationRevision' in value || 'programRevision' in value || 'programName' in value || value.checkIn !== undefined) return null;
    if (!schedule || typeof schedule.entryId !== 'string' || !schedule.entryId.trim() || schedule.entryId.length > 300
      || typeof schedule.date !== 'string' || schedule.date < '0001-01-01' || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.date)
      || new Date(schedule.date).toISOString().slice(0, 10) !== schedule.date
      || typeof schedule.sport !== 'string' || !schedule.sport.trim() || schedule.sport.length > 80
      || (schedule.planRevision !== undefined && (typeof schedule.planRevision !== 'string' || !uuid.test(schedule.planRevision)))
      || (schedule.minimumDurationS !== undefined && (!Number.isSafeInteger(schedule.minimumDurationS)
        || schedule.minimumDurationS < 1 || schedule.minimumDurationS > 86_400 || schedule.sport === 'Strength training'))
      || value.day?.id !== sessionId || typeof value.day.name !== 'string' || !value.day.name.trim() || value.day.name.length > 100
      || !Array.isArray(value.day.exercises) || !training && value.day.exercises.length !== 0) return null;
    return { mode: 'scheduled', schedule: { entryId: schedule.entryId, date: schedule.date, sport: schedule.sport,
      ...(schedule.planRevision ? { planRevision: schedule.planRevision } : {}),
      ...(schedule.minimumDurationS === undefined ? {} : { minimumDurationS: schedule.minimumDurationS }) },
      day: sessionDay(value.day), ...context };
  }
  if (value.mode === 'freestyle') {
    if (value.programId !== undefined || value.programRevision !== undefined || value.programName !== undefined
      || value.rotationRevision !== undefined || value.day?.id !== sessionId || value.day.name !== freestyleWorkoutTitle
      || !Array.isArray(value.day.exercises) || value.day.exercises.length !== 0) return null;
    return { mode: 'freestyle', day: { id: sessionId, name: freestyleWorkoutTitle, exercises: [] }, ...context };
  }
  if ((value.mode !== undefined && value.mode !== 'alternative')
    || (value.mode === 'alternative' && value.rotationRevision !== undefined) || typeof value.programId !== 'string' || !uuid.test(value.programId)
    || !isRevision(value.programRevision) || value.programRevision === 0 || value.programRevision > 2147483647
    || (value.rotationRevision !== undefined && (!isRevision(value.rotationRevision)
      || value.rotationRevision === 0 || value.rotationRevision > 2147483647))) return null;
  const plan = parseProgramDraft({ name: value.programName, days: [value.day] });
  return { ...(value.mode === 'alternative' ? { mode: 'alternative' as const } : {}), programId: value.programId.toLowerCase(), programRevision: value.programRevision, programName: plan.name, day: plan.days[0],
    ...(value.rotationRevision === undefined ? {} : { rotationRevision: value.rotationRevision }), ...context };
}

export function workoutDraft(value: unknown): WorkoutDraft | null {
  if (!value || typeof value !== 'object') return null;
  const { id, status, startedAt, finishedAt, timeZone, title, notes, gymWorkout, gymSets, gymCompleted, gymFinish, strengthResult: result, gymAdjustments: adjustments } = value as Partial<WorkoutDraft>;
  const zone = timeZoneName(timeZone);
  if (typeof id !== 'string' || !uuid.test(id) || !zone
    || (status !== 'active' && status !== 'completed' && status !== 'abandoned')
    || !isTimestamp(startedAt) || (status === 'active' ? finishedAt !== null : !isTimestamp(finishedAt))
    || (finishedAt !== null && finishedAt !== undefined && finishedAt < startedAt)
    || typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 100
    || typeof notes !== 'string' || notes.length > 2000) return null;
  const base = { id: id.toLowerCase(), status, startedAt, finishedAt: finishedAt ?? null, timeZone: zone, title: title.trim(), notes };
  if (gymWorkout === undefined) return gymSets === undefined && gymCompleted === undefined && gymFinish === undefined && adjustments === undefined && result === undefined ? base : null;
  if (gymFinish !== undefined && (status !== 'completed' || !['advanced', 'partial', 'rotation_changed', 'unlinked'].includes(gymFinish))) return null;
  try {
    const snapshot = gymWorkoutSnapshot(gymWorkout, base.id);
    if (!snapshot || ((snapshot.mode === 'freestyle' || snapshot.mode === 'scheduled' || snapshot.mode === 'custom') && gymFinish !== undefined && gymFinish !== 'unlinked')) return null;
    if ((snapshot.mode === 'scheduled' || snapshot.mode === 'custom') && snapshot.day.name !== base.title) return null;
    const strengthResult = result === undefined ? undefined : readStrengthResult(result, Date.parse(finishedAt ?? '') - Date.parse(startedAt));
    if (result !== undefined && (status !== 'completed' || !snapshot.training || !strengthResult)) return null;
    const { day } = snapshot;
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
    if (!gymSetLinksAreValid(actual)) return null;
    const edited = adjustments === undefined ? undefined : gymAdjustments(day, adjustments, actual);
    if (edited === null) return null;
    return { ...base, gymWorkout: snapshot,
      ...(actual.length ? { gymSets: actual } : {}), ...(completed.length ? { gymCompleted: completed } : {}),
      ...(edited && (edited.skipped.length || Object.keys(edited.swaps).length || edited.order || edited.added || edited.skippedExercises) ? { gymAdjustments: edited } : {}),
      ...(gymFinish ? { gymFinish } : {}), ...(strengthResult ? { strengthResult } : {}) };
  } catch { return null; }
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value && value >= '0001-01-01';
}

export function workoutOperation(value: unknown, added?: readonly GymAddedExercise[]): WorkoutOperation | null {
  if (!value || typeof value !== 'object') return null;
  const { id, deviceId, baseRevision, draft, actualSet, undoSet, exerciseCompletion, correctSet, adjustment } = value as Partial<WorkoutOperation>;
  const parsed = workoutDraft(draft);
  if (typeof id !== 'string' || !uuid.test(id) || typeof deviceId !== 'string' || !uuid.test(deviceId)
    || !isRevision(baseRevision) || baseRevision >= 2_147_483_647 || !parsed || parsed.gymSets || parsed.gymCompleted || parsed.gymFinish || parsed.gymAdjustments
    || (parsed.gymWorkout && baseRevision === 0 && (parsed.status === 'completed'
      || ((parsed.gymWorkout.mode === 'freestyle' || parsed.gymWorkout.mode === 'scheduled' || parsed.gymWorkout.mode === 'custom') && parsed.status !== 'active')))) return null;
  const sessionDay = parsed.gymWorkout && gymSessionDay(parsed.gymWorkout.day, added);
  const set = actualSet === undefined ? undefined : (sessionDay && parsed.status !== 'abandoned' && baseRevision > 0
    ? gymSet(sessionDay, actualSet, parsed.startedAt) : null);
  if (set === null || (correctSet !== undefined && (correctSet !== true || !set))) return null;
  if (exerciseCompletion !== undefined && (!exerciseCompletion || set || parsed.status !== 'active' || baseRevision === 0
    || typeof exerciseCompletion.completed !== 'boolean'
    || !sessionDay?.exercises.some(exercise => exercise.id === exerciseCompletion.exerciseId))) return null;
  const edited = adjustment === undefined ? undefined : (!set && !exerciseCompletion && parsed.status === 'active'
    && baseRevision > 0 && sessionDay ? gymAdjustment(sessionDay, adjustment, added !== undefined) : null);
  const undo = undoSet === undefined ? undefined : gymSlot(undoSet);
  if (edited === null || undoSet !== undefined && (!undo || !parsed.gymWorkout?.training || parsed.status !== 'active' ||
    baseRevision === 0 || set || exerciseCompletion || edited || !uuid.test(undo.exerciseId) || !uuid.test(undo.groupId) ||
    undo.number < 1 || undo.number > 60)) return null;
  if (parsed.strengthResult && (baseRevision === 0 || set || undo || edited || exerciseCompletion)) return null;
  return { id: id.toLowerCase(), deviceId: deviceId.toLowerCase(), baseRevision, draft: parsed, ...(set ? { actualSet: set } : {}),
    ...(correctSet ? { correctSet: true } : {}), ...(undo ? { undoSet: undo } : {}), ...(edited ? { adjustment: edited } : {}),
    ...(exerciseCompletion ? { exerciseCompletion: { exerciseId: exerciseCompletion.exerciseId, completed: exerciseCompletion.completed } } : {}) };
}

export type AccountPreferences = { timeZone: string; revision: number; training?: TrainingPreferences | null };
