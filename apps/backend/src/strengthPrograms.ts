import { parseProgramChange, parseProgramDraft, parseRotationSelection, type ProgramVersion } from '../../../packages/user-sync/src/strengthProgram';
import { ApiError } from './http';
import type { Supabase } from './supabase';
import { readStrengthEnginePreferences } from '../../../packages/user-sync/src/strengthEnginePreferences';
import { uuid, isRevision } from '../../../packages/user-sync/src/contract';
import { reviewStrengthRotation } from '../../../packages/engine-core/src/strengthRotation';
import { readWorkoutSessions } from './workoutSessions';

type Row = { program_id: string; revision: number; saved_at: string; draft: unknown };
type RotationRow = Row & { selection_revision: number; next_day_id: string };
type Saved = { status: 'saved'; version: Row } | { status: 'conflict' | 'invalid' | 'limit' };

const version = (row: Row): ProgramVersion => ({ programId: row.program_id, revision: row.revision,
  savedAt: row.saved_at, draft: parseProgramDraft(row.draft) });

export async function readStrengthPrograms(db: Supabase, id: string | null) {
  const rows = await db.userRpc<Row[]>('forth_read_strength_programs', { p_program_id: id });
  return rows.map(version);
}

export async function readStrengthRotation(db: Supabase) {
  const [row] = await db.userRpc<RotationRow[]>('forth_read_strength_rotation', {});
  if (!row) return null;
  const program = version(row);
  if (!program.draft.days.some(day => day.id.toLowerCase() === row.next_day_id)) {
    throw new ApiError(502, 'INVALID_ROTATION_RESPONSE', 'FORTH could not confirm the next workout.');
  }
  return { program, selectionRevision: row.selection_revision, nextDayId: row.next_day_id };
}

export async function selectStrengthRotation(db: Supabase, input: unknown) {
  let selection;
  try { selection = parseRotationSelection(input); }
  catch (error) { throw new ApiError(400, 'INVALID_ROTATION', (error as Error).message); }
  const status = await db.rpc<string>('forth_select_strength_rotation', { p_user_id: db.owner,
    p_program_id: selection.programId, p_program_revision: selection.programRevision, p_base_selection: selection.baseSelection });
  if (status === 'conflict') throw new ApiError(409, 'ROTATION_CONFLICT', 'The active program changed. Review it before choosing again.');
  if (status === 'missing') throw new ApiError(404, 'PROGRAM_MISSING', 'This program version is unavailable.');
  if (status !== 'selected') throw new ApiError(502, 'INVALID_ROTATION_RESPONSE', 'FORTH could not confirm your selection.');
  return readStrengthRotation(db);
}

export async function saveStrengthProgram(db: Supabase, input: unknown) {
  let change;
  try { change = parseProgramChange(input); }
  catch (error) { throw new ApiError(400, 'INVALID_STRENGTH_PROGRAM', (error as Error).message); }
  const saved = await db.rpc<Saved>('forth_save_strength_program', { p_user_id: db.owner, p_program_id: change.programId,
    p_operation_id: change.operationId, p_base_revision: change.baseRevision, p_draft: change.draft });
  if (saved.status === 'conflict') throw new ApiError(409, 'PROGRAM_CONFLICT', 'A newer version exists. Keep this draft or open the latest program.');
  if (saved.status === 'invalid') throw new ApiError(409, 'PROGRAM_OPERATION_REUSED', 'This edit belongs to another program version.');
  if (saved.status === 'limit') throw new ApiError(409, 'PROGRAM_LIMIT', 'This account has reached 50 programs.');
  if (saved.status !== 'saved') throw new ApiError(502, 'INVALID_PROGRAM_RESPONSE', 'FORTH could not confirm the program version.');
  return version(saved.version);
}

async function rotationReviewState(db: Supabase) {
  const rotation = await readStrengthRotation(db);
  if (!rotation) return { rotation, review: null, settingsRevision: null };
  const [state] = await db.userRpc<{ changed_at: string; settings: string | null; settings_revision: number | null }[]>('forth_read_rotation_review', {});
  let settings = null;
  try { settings = state?.settings ? JSON.parse(state.settings) : null; } catch { /* Legacy invalid preferences cannot authorize a change. */ }
  const preferences = readStrengthEnginePreferences(settings);
  if (!state || !preferences.flexibleRotation) return { rotation, review: null, settingsRevision: state?.settings_revision ?? null };
  const cutoff = new Date().toISOString();
  const [workouts, restrictions] = await Promise.all([readWorkoutSessions(db),
    db.data<{id: string}[]>('active_restrictions?' + new URLSearchParams({ user_id: 'eq.' + db.owner, select: 'id',
      released_at: 'is.null', effective_at: 'lte.' + cutoff, limit: '1' }))]);
  const review = restrictions.length ? null
    : reviewStrengthRotation(rotation, new Date(state.changed_at).toISOString(), workouts, preferences, cutoff);
  return { rotation, review, settingsRevision: state?.settings_revision ?? null };
}

export async function getStrengthRotationReview(db: Supabase) {
  return (await rotationReviewState(db)).review;
}

export async function changeStrengthRotation(db: Supabase, input: unknown) {
  const change = input as Record<string, unknown> | null;
  if (!change || !isRevision(change.baseSelection) || change.baseSelection < 1 || change.baseSelection >= 2147483647
    || typeof change.nextDayId !== 'string' || !uuid.test(change.nextDayId)
    || (change.action !== 'manual' && change.action !== 'review' && change.action !== 'auto')) {
    throw new ApiError(400, 'INVALID_ROTATION', 'Choose a valid rotation day.');
  }
  const nextDay = change.nextDayId.toLowerCase();
  const manual = change.action === 'manual';
  const state = manual ? null : await rotationReviewState(db);
  const review = state?.review;
  if (!manual && (!review || review.baseSelection !== change.baseSelection || review.nextDayId !== nextDay
    || review.workoutId !== change.workoutId || review.workoutRevision !== change.workoutRevision
    || (change.action === 'auto' && review.decision !== 'AUTO'))) {
    throw new ApiError(409, 'ROTATION_CONFLICT', 'The evidence or preferences changed. Refresh the rotation before confirming.');
  }
  const status = await db.rpc<string>('forth_apply_rotation_review', { p_base: change.baseSelection,
    p_next: nextDay, p_authority: change.action, p_workout: review?.workoutId ?? null, p_workout_revision: review?.workoutRevision ?? null,
    p_settings_revision: state?.settingsRevision ?? null });
  if (status === 'active') throw new ApiError(409, 'ACTIVE_WORKOUT', 'Finish or discard the active workout before changing the rotation.');
  if (status === 'conflict') throw new ApiError(409, 'ROTATION_CONFLICT', 'The rotation changed. Refresh it before choosing again.');
  if (status !== 'applied') throw new ApiError(400, 'INVALID_ROTATION', 'That day is unavailable in this rotation.');
  return readStrengthRotation(db);
}
