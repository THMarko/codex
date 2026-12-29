import { gymRecordedSetTypes, maxGymSetParts, type GymRecordedSetType } from '../../../packages/user-sync/src/gymSet';

type DraftPart = { id: string; value: string; load: string; pause: string };
export type SetDraft = { value: string; load: string; showLoad: boolean; type: GymRecordedSetType; parts: DraftPart[]; partner: string };

const prefix = (owner: string, session: string) => 'forth.set-draft.v1.' + owner + '.' + session + '.';

export function setDraftKey(owner: string, session: string, slot: string, exercise: string, measurement: string) {
  return prefix(owner, session) + JSON.stringify([slot, exercise, measurement]);
}

export function readSetDraft(key: string): SetDraft | null {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null');
    const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 100;
    if (!data || !text(data.value) || !text(data.load) || !text(data.partner) || typeof data.showLoad !== 'boolean'
      || !gymRecordedSetTypes.includes(data.type) || !Array.isArray(data.parts) || data.parts.length > maxGymSetParts
      || !data.parts.every((part: DraftPart) => part && text(part.id) && text(part.value) && text(part.load) && text(part.pause))) return null;
    return data;
  } catch { return null; }
}

export function clearWorkoutSetDrafts(owner: string, session: string) {
  try {
    const start = prefix(owner, session);
    for (const key of Object.keys(localStorage)) if (key.startsWith(start)) localStorage.removeItem(key);
  } catch { /* A committed workout does not depend on clearing its form drafts. */ }
}
