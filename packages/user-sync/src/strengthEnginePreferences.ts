import { strengthGoals, type StrengthGoal } from './strengthProgram';

export const strengthEnginePresets = ['Manual', 'Assisted', 'Adaptive'] as const;
export type StrengthEnginePreset = typeof strengthEnginePresets[number];
export const engineFeatureLabels = {
  smartSets: 'Smart weight and rep recommendations',
  liveAdjustments: 'Live workout adjustments',
  progressiveOverload: 'Progressive overload recommendations',
  deload: 'Deload recommendations',
  smartRest: 'Smart rest recommendations',
  recoveryPlanning: 'Recovery-aware planning',
  exerciseOptimization: 'Exercise optimization',
  flexibleRotation: 'Flexible rotation adjustments',
} as const;
export type EngineFeature = keyof typeof engineFeatureLabels;
export const engineFeatures = Object.keys(engineFeatureLabels) as EngineFeature[];
export type EngineFeatures = Record<EngineFeature, boolean>;
export type StrengthEnginePreferences = EngineFeatures & { enginePreset: StrengthEnginePreset; policyVersion: 1; autoRotation: boolean };

export function featuresForPreset(preset: StrengthEnginePreset): EngineFeatures {
  const assisted = preset !== 'Manual';
  return { smartSets: assisted, liveAdjustments: preset === 'Adaptive', progressiveOverload: assisted,
    deload: assisted, smartRest: assisted, recoveryPlanning: assisted, exerciseOptimization: assisted, flexibleRotation: assisted };
}

export function readStrengthEnginePreferences(raw: Partial<StrengthEnginePreferences> | null): StrengthEnginePreferences {
  const enginePreset = strengthEnginePresets.find(preset => preset === raw?.enginePreset) ?? 'Manual';
  return {
    // Preserve every existing switch. The source of a training plan is a separate setting.
    smartSets: raw?.smartSets === true, liveAdjustments: raw?.liveAdjustments === true,
    progressiveOverload: raw?.progressiveOverload === true, deload: raw?.deload === true, smartRest: raw?.smartRest === true,
    recoveryPlanning: raw?.recoveryPlanning !== false, exerciseOptimization: raw?.exerciseOptimization === true,
    flexibleRotation: raw?.flexibleRotation === true,
    enginePreset, policyVersion: 1,
    autoRotation: raw?.policyVersion === 1 && enginePreset === 'Adaptive' && raw.autoRotation === true,
  };
}

export type ExerciseGoal = { exerciseId: string; accessories: string[] } & (
  { kind: 'continuous' } | { kind: 'target'; reps: number; loadKg?: number; due?: string }
);
export type StrengthGoalProfile = { general: StrengthGoal[]; exercises: ExerciseGoal[] };

export function parseStrengthGoalProfile(raw: unknown): StrengthGoalProfile {
  if (raw === undefined || raw === null) return { general: [], exercises: [] };
  const entry = raw as StrengthGoalProfile;
  const general = entry.general;
  const exercises = entry.exercises;
  const exerciseId = (id: unknown): id is string => typeof id === 'string' && id.trim() === id && id.length > 0 && id.length <= 160;
  const validDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!Array.isArray(general) || general.length > strengthGoals.length || new Set(general).size !== general.length
    || !general.every(goal => strengthGoals.includes(goal)) || !Array.isArray(exercises) || exercises.length > 12) {
    throw new Error('Review your strength goals before saving.');
  }
  const ids = new Set<string>();
  return { general: [...general], exercises: exercises.map(goal => {
    if (!goal || !exerciseId(goal.exerciseId) || ids.has(goal.exerciseId) || !Array.isArray(goal.accessories)
      || goal.accessories.length > 4 || new Set(goal.accessories).size !== goal.accessories.length
      || goal.accessories.some(id => !exerciseId(id) || id === goal.exerciseId)) throw new Error('Choose distinct exercises and accessories.');
    ids.add(goal.exerciseId);
    const base = { exerciseId: goal.exerciseId, accessories: [...goal.accessories] };
    if (goal.kind === 'continuous') return { ...base, kind: 'continuous' };
    if (goal.kind !== 'target' || !Number.isInteger(goal.reps) || goal.reps < 1 || goal.reps > 500
      || (goal.loadKg !== undefined && (!Number.isFinite(goal.loadKg) || goal.loadKg < 0 || goal.loadKg > 2000))
      || (goal.due !== undefined && !validDate(goal.due))) throw new Error('Enter valid target reps, an optional load and date.');
    return { ...base, kind: 'target', reps: goal.reps, ...(goal.loadKg === undefined ? {} : { loadKg: goal.loadKg }),
      ...(goal.due ? { due: goal.due } : {}) };
  }) };
}
