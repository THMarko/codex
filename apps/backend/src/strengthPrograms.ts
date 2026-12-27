import { parseProgramChange, parseProgramDraft, type ProgramVersion } from '../../../packages/user-sync/src/strengthProgram';
import { ApiError } from './http';
import type { Supabase } from './supabase';

type Row = { program_id: string; revision: number; saved_at: string; draft: unknown };
type Saved = { status: 'saved'; version: Row } | { status: 'conflict' | 'invalid' | 'limit' };

const version = (row: Row): ProgramVersion => ({ programId: row.program_id, revision: row.revision,
  savedAt: row.saved_at, draft: parseProgramDraft(row.draft) });

export async function readStrengthPrograms(db: Supabase, id: string | null) {
  const rows = await db.userRpc<Row[]>('forth_read_strength_programs', { p_program_id: id });
  return rows.map(version);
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
