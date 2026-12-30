import type { ExerciseEquipmentNeeds } from '../../../user-sync/src/gymProfile';
import type { TrainingMode } from '../../../user-sync/src/strengthSession';

export const gymGoals = ['HYPERTROPHY', 'STRENGTH', 'WEIGHT_MANAGEMENT', 'ENDURANCE', 'ATHLETICISM', 'GENERAL_FITNESS'] as const;
export type GymGoal = typeof gymGoals[number];
export type Level = 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
export type AbsMode = 'SELF_AT_END' | 'ENGINE_WEEKLY';
export type RepRange = readonly [number, number];
export type Resistance = { scheme: string; availableKg?: readonly number[]; rangeKg?: { minimum:number; maximum:number; step:number } };
export type GymExercise = ExerciseEquipmentNeeds & {
  id: string; name: string; category: 'MACHINE' | 'FREE_WEIGHT' | 'BODYWEIGHT' | 'FUNCTIONAL' | 'OTHER';
  primary: readonly string[]; secondary: readonly string[]; tertiary?: readonly string[];
  pattern?: string; isolation?: boolean; reps?: RepRange; goals?: Partial<Record<GymGoal, 0 | 0.5 | 1>>;
  resistance?: Resistance; aliases?: readonly string[]; measurement?: 'Reps' | 'Weight + reps';
};
export type GymProfile = {
  experience: Level; goals: readonly GymGoal[]; priorityMuscles: readonly string[]; absMode: AbsMode;
  favorite?: readonly string[]; avoid?: readonly string[]; durationMinutes?: number;
  routineReplacements?: Readonly<Record<string,string>>; swapDeclines?: readonly PreferenceEvent[];
};
export type GymSetEvidence = {
  id: string; exerciseId: string; working: boolean; completed: boolean; reps: number | null;
  load: number | null; unit: 'KG' | 'LB' | null; scheme: string | null;
};
export type GymActual = {
  id: string; revision: number; day: string; knownAt: string; completed: boolean;
  mode: TrainingMode; sets: readonly GymSetEvidence[]; planned?: readonly TrainingExercise[];
  planId?: string; gymId?: string; voluntary?: readonly string[];
};
export type PreferenceEvent = {
  id: string; workoutId: string; day: string; exerciseId: string; kind: 'CHOSEN' | 'DECLINED' | 'SWAP' | 'SWAP_DECLINED';
  originalId?: string;
};
export type TrainingExercise = {
  exerciseId: string; sets: number; reps: RepRange; loadKg: number | null;
  progression: 'BASELINE' | 'HOLD' | 'INCREASE' | 'LIGHTER';
};
export type GymPlan = {
  id: string; date: string; mode: TrainingMode; state: 'PLANNED' | 'STARTED' | 'COMPLETED' | 'SKIPPED';
  intent: 'PLAN_DAY' | 'CUSTOM'; target: readonly string[]; items: readonly TrainingExercise[];
  pinned?: boolean; generated?: boolean; selfManagedAbs?: boolean; routineSince?: string;
};
export type GymInput = {
  userId: string; date: string; cutoff: string; id: string; seed: number; catalogVersion: string;
  configVersion?: string; mode: TrainingMode; intent: GymPlan['intent'];
  profile: GymProfile; target: readonly string[]; equipment: readonly string[]; catalog: readonly GymExercise[];
  actuals?: readonly GymActual[]; future?: readonly GymPlan[]; routine?: GymPlan;
  preferences?: readonly PreferenceEvent[]; openDates?: readonly string[];
};
export type Exposure = Record<string, number>;
export type GymResult = {
  status: 'VALID' | 'PARTIAL_VALIDATED' | 'NO_FEASIBLE_PLAN' | 'INVALID' | 'USER_CONTROLLED';
  plan: GymPlan | null;
  engineVersion: string; schemaVersion: number; configVersion: string; catalogVersion: string; seed: number;
  diagnostics: { issues: string[]; nodes: number; minutes: number; machineRatio: number | null; volume: Exposure; lighter: string[];
    movementCounts: Record<string,number>; maximumRedundancy: number | null };
};
