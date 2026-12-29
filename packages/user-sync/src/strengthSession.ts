import { uuid } from './contract';

export const trainingModes = ['AI Assisted', 'Guided', 'Manual', 'Free'] as const;
export const muscleGroups = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Legs', 'Abs'] as const;
export type TrainingMode = typeof trainingModes[number];
export type MuscleGroup = typeof muscleGroups[number];
export type StrengthSetup = { mode: TrainingMode; muscles: MuscleGroup[]; sharedGroup?: string };
export type StrengthResult = { durationMs: number; difficulty?: number };
export const maxStrengthDurationMs = 30 * 86_400_000;

export function readStrengthSetup(input: unknown): StrengthSetup | null {
  if (!input || typeof input !== 'object') return null;
  const { mode, muscles, sharedGroup } = input as StrengthSetup;
  if (!trainingModes.includes(mode) || !Array.isArray(muscles) || muscles.length > muscleGroups.length ||
    muscles.some(muscle => !muscleGroups.includes(muscle)) || new Set(muscles).size !== muscles.length ||
    (sharedGroup !== undefined && (typeof sharedGroup !== 'string' || !uuid.test(sharedGroup)))) return null;
  return { mode, muscles, ...(sharedGroup ? { sharedGroup: sharedGroup.toLowerCase() } : {}) };
}

export function readStrengthResult(input: unknown, wallTime: number): StrengthResult | null {
  if (!input || typeof input !== 'object') return null;
  const { durationMs, difficulty } = input as StrengthResult;
  if (!Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > Math.min(wallTime, maxStrengthDurationMs) ||
    (difficulty !== undefined && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5))) return null;
  return { durationMs, ...(difficulty === undefined ? {} : { difficulty }) };
}
