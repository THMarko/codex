import { AccountError, request } from '../../account/api';
import type { ProgramChange, ProgramVersion } from '../../../packages/user-sync/src/strengthProgram';

async function fetchPrograms(owner: string, path: string, signal: AbortSignal, change?: ProgramChange) {
  const response = await request(path, { method: change ? 'POST' : 'GET', signal,
    headers: { 'X-Forth-User': owner }, body: change ? JSON.stringify(change) : undefined });
  const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || !data) throw new AccountError(data?.error?.message || 'FORTH could not reach your programs.',
    response.status, null, data?.error?.code ?? null);
  return data;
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
