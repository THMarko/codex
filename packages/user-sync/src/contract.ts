const dataPrefixes = [
  'forth.session.', 'forth.approved-plan.', 'forth.personal-event.', 'forth.folk-dance.',
  'forth.habit-definition.', 'forth.habit.', 'forth.supplement.product.',
  'forth.supplement.intake.', 'forth.supplement.reminder.', 'forth.training-goal.', 'forth.weight.',
];

export const syncPageSize = 100;
export const accountProtocol = { header: 'X-Forth-Account-Version', version: '2' } as const;
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const syncBatchSize = 20;
export const syncBodyLimit = 12 * 1024 * 1024;
export const customExercisePrefix = 'forth.custom-exercise.';
export const gymProfilePrefix = 'forth.gym-profile.';
export const gymSettingsKey = 'forth.gym-settings';
export const gymModeSettingsKey = 'forth.gym-mode-settings';
export const gymTemplatePrefix = 'forth.gym-template.';
export function isStrengthDataKey(key: unknown): boolean {
  return typeof key === 'string' && (key === gymSettingsKey || key === gymModeSettingsKey || [customExercisePrefix, gymProfilePrefix, gymTemplatePrefix]
    .some(prefix => key.startsWith(prefix) && uuid.test(key.slice(prefix.length))));
}

export type SyncRecord = { key: string; value: string | null; revision: number };
export type SyncOperation = {
  id: string; key: string; value: string | null; base: string | null; baseRevision: number; legacy: boolean; previousId?: string;
};

export function isDataKey(key: unknown): key is string {
  return typeof key === 'string' && (key === 'forth.training-profile' || key === 'forth.today-layout.mobile' || key === 'forth.today-layout.desktop' || key === 'forth.calendar.view' || key === 'forth.progress.range' || key === 'forth.notifications.preferences'
    || isStrengthDataKey(key)
    || dataPrefixes.some(prefix => key.startsWith(prefix) && key.length > prefix.length));
}

export function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isSyncRecord(entry: unknown): entry is SyncRecord {
  if (typeof entry !== 'object' || entry === null) return false;
  const { key, value, revision } = entry as SyncRecord;
  return isDataKey(key) && (typeof value === 'string' || value === null) && isRevision(revision) && revision > 0;
}
