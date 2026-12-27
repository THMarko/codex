import { parseProgramChange, parseProgramDraft, parseRotationSelection, type ProgramVersion } from '../../../packages/user-sync/src/strengthProgram';
import { ApiError } from './http';
import type { Supabase } from './supabase';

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
