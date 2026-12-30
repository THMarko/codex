import {
  workoutDraft, workoutOperation, type SessionStatus, type WorkoutConflict, type WorkoutOperation, type WorkoutSession, type WorkoutSyncResult,
} from '../../../packages/user-sync/src/workoutSession';
import { ApiError, uuid } from './http';
import type { Supabase } from './supabase';

type SessionRow = {
  user_id: string; id: string; revision: number; status: SessionStatus; started_at: string;
  finished_at: string | null; local_date: string; time_zone: string; title: string; notes: string;
  gym_workout?: unknown;
  gym_sets?: unknown;
  gym_completed?: unknown;
  gym_finish?: unknown;
  strength_result?: unknown;
  gym_adjustments?: unknown;
};
type MutationResponse =
  | { status: 'applied'; session: SessionRow }
  | { status: 'review'; reason: WorkoutConflict['reason']; session: SessionRow | null }
  | { status: 'invalid' };

function sessionSnapshot(row: SessionRow, owner: string): WorkoutSession {
  if (row.user_id !== owner) throw new ApiError(502, 'INVALID_WORKOUT_RESPONSE', 'FORTH received an invalid workout response.');
  const draft = workoutDraft({
    id: row.id, revision: row.revision, status: row.status, startedAt: new Date(row.started_at).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    timeZone: row.time_zone, title: row.title, notes: row.notes, gymWorkout: row.gym_workout ?? undefined,
    gymSets: row.gym_sets ?? undefined, gymCompleted: row.gym_completed ?? undefined, gymFinish: row.gym_finish ?? undefined,
    gymAdjustments: row.gym_adjustments ?? undefined, strengthResult: row.strength_result ?? undefined,
  });
  if (!draft) throw new ApiError(502, 'INVALID_WORKOUT_RESPONSE', 'FORTH received an invalid workout response.');
  return { ...draft, revision: row.revision, localDate: row.local_date };
}

const sessionQuery = 'workout_sessions?select=user_id,id,revision,status,started_at,finished_at,local_date,time_zone,title,notes,gym_workout,gym_sets,gym_completed,gym_finish,gym_adjustments,strength_result';

export async function readWorkoutSessions(db: Supabase) {
  const [active, recent] = await Promise.all([
    db.data<SessionRow[]>(sessionQuery + '&status=eq.active&limit=1'),
    db.data<SessionRow[]>(sessionQuery + '&status=neq.active&order=updated_at.desc,id.asc&limit=40'),
  ]);
  return [...active, ...recent].map(row => sessionSnapshot(row, db.owner));
}

export async function readWorkoutById(db: Supabase, id: string) {
  if (!uuid.test(id)) throw new ApiError(400, 'INVALID_WORKOUT_ID', 'Choose a valid workout.');
  const [row] = await db.data<SessionRow[]>(sessionQuery + '&status=eq.completed&id=eq.' + id + '&limit=1');
  return row ? sessionSnapshot(row, db.owner) : null;
}

const archiveSize = 25;

export async function readWorkoutArchive(db: Supabase, cursor: string | null) {
  const params = new URLSearchParams({ status: 'eq.completed', gym_workout: 'not.is.null',
    order: 'finished_at.desc,id.asc', limit: String(archiveSize + 1) });
  if (cursor !== null) {
    const [finished, id, extra] = cursor.split('~');
    if (extra !== undefined || !uuid.test(id ?? '') ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(finished) ||
      !Number.isFinite(Date.parse(finished))) throw new ApiError(400, 'INVALID_WORKOUT_CURSOR', 'Choose a valid history page.');
    params.set('or', '(finished_at.lt."' + finished + '",and(finished_at.eq."' + finished + '",id.gt.' + id + '))');
  }
  const rows = await db.data<SessionRow[]>(sessionQuery + '&' + params);
  const last = rows[archiveSize - 1];
  return { sessions: rows.slice(0, archiveSize).map(row => sessionSnapshot(row, db.owner)),
    nextCursor: rows.length > archiveSize ? last.finished_at + '~' + last.id : null };
}

export async function syncWorkoutSession(db: Supabase, input: unknown): Promise<WorkoutSyncResult> {
  let operation = workoutOperation(input);
  const start=operation?.baseRevision===0 ? operation.draft : undefined;
  const stamp=start?.gymWorkout?.training?.engine;
  if (stamp && start?.gymWorkout) {
    const valid = Date.parse(stamp.cutoff)<=Date.parse(start.startedAt) && start.gymWorkout.day.exercises.length>=1 &&
      start.gymWorkout.day.exercises.length<=8 && start.gymWorkout.day.exercises.every(exercise=>
        ['Reps','Weight + reps'].includes(exercise.measurement) && exercise.sets.length===1 && exercise.sets.every(group=>
          group.type==='Working' && group.count>=2 && group.count<=4 && group.minimum!==undefined && group.maximum!==undefined &&
          group.minimum>=5 && group.maximum<=20 && (exercise.measurement==='Weight + reps' || group.loadKg===undefined)));
    const exercises = start.gymWorkout.day.exercises.map(exercise=>exercise.exerciseId);
    if (!valid || new Set(exercises).size!==exercises.length) throw new ApiError(400,'INVALID_GYM_ENGINE_PLAN','This workout plan is unavailable.');
  }
  if (!operation && input && typeof input === 'object') {
    const request = input as Partial<WorkoutOperation>;
    const requested = workoutDraft(request.draft);
    if (requested?.gymWorkout && requested.status !== 'abandoned') {
      const ids = requested.gymWorkout.day.exercises.map(exercise => exercise.id);
      const adjustment = request.adjustment;
      const exerciseId = request.actualSet?.exerciseId ?? request.exerciseCompletion?.exerciseId
        ?? (adjustment && 'exerciseId' in adjustment ? adjustment.exerciseId : undefined);
      const extendedOrder = adjustment?.kind === 'reorder' && Array.isArray(adjustment.order) &&
        adjustment.order.length > ids.length && ids.every(id => adjustment.order.includes(id));
      if (extendedOrder || (typeof exerciseId === 'string' && !ids.includes(exerciseId))) {
        const [row] = await db.data<SessionRow[]>(sessionQuery + '&id=eq.' + requested.id + '&limit=1');
        const added = row && sessionSnapshot(row, db.owner).gymAdjustments?.added;
        if (added?.length) operation = workoutOperation(input, added);
      }
    }
  }
  if (!operation) throw new ApiError(400, 'INVALID_WORKOUT_OPERATION', 'This workout edit is invalid.');
  const { draft } = operation;
  const actualSet = draft.strengthResult ? { strengthResult: draft.strengthResult } : operation.undoSet ? { undoSet: operation.undoSet } : operation.adjustment ? { adjustment: operation.adjustment } : operation.correctSet ? { ...operation.actualSet, correction: true } : operation.actualSet;
  const rpc = operation.exerciseCompletion ? 'forth_apply_gym_exercise_completion' : actualSet ? 'forth_apply_gym_set'
    : draft.gymWorkout ? 'forth_apply_gym_workout' : 'forth_apply_workout_session';
  const result = await db.rpc<MutationResponse>(rpc, {
    p_operation_id: operation.id, p_device_id: operation.deviceId, p_base_revision: operation.baseRevision,
    p_session_id: draft.id, p_started_at: draft.startedAt, p_time_zone: draft.timeZone,
    p_status: draft.status, p_finished_at: draft.finishedAt, p_title: draft.title, p_notes: draft.notes,
    ...(draft.gymWorkout ? { p_gym_workout: draft.gymWorkout } : {}),
    ...(actualSet || operation.exerciseCompletion ? { p_actual_set: actualSet ?? null } : {}),
    ...(operation.exerciseCompletion ? { p_exercise_completion: operation.exerciseCompletion } : {}),
  });
  if (result.status === 'invalid') throw new ApiError(409, 'WORKOUT_OPERATION_REUSED', 'This edit ID already belongs to a different workout change.');
  if (result.status === 'review') {
    return { status: 'review', reason: result.reason, session: result.session?.id ? sessionSnapshot(result.session, db.owner) : null };
  }
  return { status: 'applied', session: sessionSnapshot(result.session, db.owner) };
}
