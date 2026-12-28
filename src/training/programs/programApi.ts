import { AccountError, request } from '../../account/api';
import { parseProgramDraft, type ProgramChange, type ProgramVersion, type RotationSelection, type StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import type { RotationReview } from '../../../packages/engine-core/src/strengthRotation';

type RotationAction = { action: 'manual' | 'auto' | 'review'; baseSelection: number; nextDayId: string;
  workoutId?: string; workoutRevision?: number };

async function fetchPrograms(owner: string, path: string, signal: AbortSignal, change?: ProgramChange | RotationSelection | RotationAction) {
  const response = await request(path, { method: change ? 'POST' : 'GET', signal,
    headers: { 'X-Forth-User': owner }, body: change ? JSON.stringify(change) : undefined });
  const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || !data) throw new AccountError(data?.error?.message || 'FORTH could not reach your programs.',
    response.status, null, data?.error?.code ?? null);
  return data;
}

export async function fetchRotationReview(owner: string, signal: AbortSignal): Promise<RotationReview | null> {
  return (await fetchPrograms(owner, '/api/strength/rotation-review', signal)).review;
}

export async function applyRotationReview(owner: string, action: RotationAction, signal: AbortSignal): Promise<StrengthRotation> {
  return (await fetchPrograms(owner, '/api/strength/rotation-review', signal, action)).rotation;
}

export async function readRotation(owner: string, signal: AbortSignal, change?: RotationSelection): Promise<StrengthRotation | null> {
  const result = await fetchPrograms(owner, '/api/strength/rotation', signal, change);
  if (result.rotation !== null && !result.rotation?.program?.draft?.days?.some(
    (day: { id: string }) => day.id.toLowerCase() === result.rotation.nextDayId)) throw new Error('FORTH could not read your next workout.');
  return result.rotation;
}

export async function readPrograms(owner: string, signal: AbortSignal, id?: string): Promise<ProgramVersion[]> {
  const result = await fetchPrograms(owner, '/api/strength/programs' + (id ? '?program=' + encodeURIComponent(id) : ''), signal);
  if (!Array.isArray(result.versions)) throw new Error('FORTH could not read your programs.');
  return result.versions;
}

export async function saveProgram(owner: string, change: ProgramChange, signal: AbortSignal): Promise<ProgramVersion> {
  const result = await fetchPrograms(owner, '/api/strength/programs', signal, change);
  if (result.version?.programId !== change.programId) throw new Error('FORTH could not confirm this save.');
  return result.version;
}

export function cachedGymPrograms(owner: string): { rotation: StrengthRotation | null; versions: ProgramVersion[] } {
  const key = 'forth.program-builder.v1.' + owner;
  let rotation: StrengthRotation | null = null;
  try {
    const saved = JSON.parse(localStorage.getItem(key + '.rotation') ?? 'null') as StrengthRotation | null;
    if (saved?.program) rotation = { ...saved, program: { ...saved.program, draft: parseProgramDraft(saved.program.draft) } };
  } catch { /* An invalid cache is safe to ignore. */ }
  try {
    const saved = JSON.parse(localStorage.getItem(key + '.versions') ?? 'null');
    const versions = Array.isArray(saved) ? saved.flatMap(version => {
      try { return [{ ...version, draft: parseProgramDraft(version.draft) }]; } catch { return []; }
    }) : [];
    return { rotation, versions };
  } catch { return { rotation, versions: [] }; }
}

export function cacheGymPrograms(owner: string, rotation?: StrengthRotation | null, versions?: ProgramVersion[]) {
  const key = 'forth.program-builder.v1.' + owner;
  try {
    if (rotation) localStorage.setItem(key + '.rotation', JSON.stringify(rotation));
    else if (rotation === null) localStorage.removeItem(key + '.rotation');
    if (versions) localStorage.setItem(key + '.versions', JSON.stringify(versions));
  } catch { /* The live list can still be used on this device. */ }
}
