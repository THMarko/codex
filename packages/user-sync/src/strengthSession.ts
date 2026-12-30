import { uuid } from './contract';

export const trainingModes = ['AI Assisted', 'Guided', 'Manual', 'Free'] as const;
export const muscleGroups = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Legs', 'Abs'] as const;
export type TrainingMode = typeof trainingModes[number];
export type MuscleGroup = typeof muscleGroups[number];
export type GymEngineStamp = { version: 'gym-1.0.0'; schemaVersion: 1; configVersion: string; catalogVersion: string; seed: number; cutoff: string; selfManagedAbs: boolean };
export type StrengthSetup = { mode: TrainingMode; muscles: MuscleGroup[]; sharedGroup?: string; engine?: GymEngineStamp };
function engineStamp(value: unknown): GymEngineStamp | null {
  if (!value || typeof value !== 'object') return null;
  const { version, schemaVersion, configVersion, catalogVersion, seed, cutoff, selfManagedAbs } = value as GymEngineStamp;
  return version==='gym-1.0.0' && schemaVersion===1 && /^gym-policy-1(?:-compact)?$/.test(configVersion) &&
    typeof catalogVersion==='string' && catalogVersion.length>0 && catalogVersion.length<=100 && Number.isSafeInteger(seed) &&
    typeof cutoff==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cutoff) &&
    Number.isFinite(Date.parse(cutoff)) && typeof selfManagedAbs==='boolean'
    ? { version, schemaVersion, configVersion, catalogVersion, seed, cutoff, selfManagedAbs } : null;
}
export type StrengthResult = { durationMs: number; difficulty?: number };
export const maxStrengthDurationMs = 30 * 86_400_000;

export function readStrengthSetup(input: unknown): StrengthSetup | null {
  if (!input || typeof input !== 'object') return null;
  const { mode, muscles, sharedGroup, engine } = input as StrengthSetup;
  const stamp = engine === undefined ? undefined : engineStamp(engine);
  if (stamp === null || stamp && mode !== 'AI Assisted' && mode !== 'Guided') return null;
  if (!trainingModes.includes(mode) || !Array.isArray(muscles) || muscles.length > muscleGroups.length ||
    muscles.some(muscle => !muscleGroups.includes(muscle)) || new Set(muscles).size !== muscles.length ||
    (sharedGroup !== undefined && (typeof sharedGroup !== 'string' || !uuid.test(sharedGroup)))) return null;
  return { mode, muscles, ...(sharedGroup ? { sharedGroup: sharedGroup.toLowerCase() } : {}), ...(stamp ? { engine: stamp } : {}) };
}

export function readStrengthResult(input: unknown, wallTime: number): StrengthResult | null {
  if (!input || typeof input !== 'object') return null;
  const { durationMs, difficulty } = input as StrengthResult;
  if (!Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > Math.min(wallTime, maxStrengthDurationMs) ||
    (difficulty !== undefined && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5))) return null;
  return { durationMs, ...(difficulty === undefined ? {} : { difficulty }) };
}
