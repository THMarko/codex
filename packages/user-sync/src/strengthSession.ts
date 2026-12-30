import { uuid } from './contract';
import type { ProgramDay } from './strengthProgram';

export const trainingModes = ['AI Assisted', 'Guided', 'Manual', 'Free'] as const;
export const muscleGroups = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Legs', 'Abs'] as const;
export type TrainingMode = typeof trainingModes[number];
export type MuscleGroup = typeof muscleGroups[number];
export type GymVolumeAdjustment = { workoutId:string; revision:number; groups:{id:string; count:number}[] };
export type GymEngineStamp = { version:'gym-1.0.0'; schemaVersion:1; configVersion:string; catalogVersion:string;
  seed:number; cutoff:string; selfManagedAbs:boolean; adaptation?:GymVolumeAdjustment };
function readGymVolumeAdjustment(value:unknown):GymVolumeAdjustment | null {
  if (!value || typeof value!=='object') return null;
  const {workoutId,revision,groups}=value as GymVolumeAdjustment;
  if (typeof workoutId!=='string' || !uuid.test(workoutId) || !Number.isInteger(revision) || revision<1 || revision>2147483647 ||
    !Array.isArray(groups) || !groups.length || groups.length>8 || groups.some(group=>!group || !uuid.test(group.id) ||
      !Number.isInteger(group.count) || group.count<2 || group.count>3) || new Set(groups.map(group=>group.id.toLowerCase())).size!==groups.length) return null;
  return {workoutId:workoutId.toLowerCase(),revision,groups:groups.map(group=>({id:group.id.toLowerCase(),count:group.count})).sort((a,b)=>a.id.localeCompare(b.id))};
}
export function applyGymVolumeAdjustment(day:ProgramDay, adaptation?:GymVolumeAdjustment):ProgramDay | null {
  if (!adaptation) return day;
  const targets=new Map(adaptation.groups.map(group=>[group.id,group.count]));
  const changed=new Set<string>();
  let invalid=false;
  const exercises=day.exercises.map(exercise=>({...exercise,sets:exercise.sets.map(group=>{
    const count=targets.get(group.id.toLowerCase());
    if (count===undefined) return group;
    if (changed.has(group.id.toLowerCase()) || group.type!=='Working' || count<2 || count>=group.count || group.count>4) invalid=true;
    changed.add(group.id.toLowerCase());
    return {...group,count};
  })}));
  return invalid || changed.size!==targets.size ? null : {...day,exercises};
}
export type StrengthSetup = { mode: TrainingMode; muscles: MuscleGroup[]; sharedGroup?: string; engine?: GymEngineStamp };
function engineStamp(value: unknown): GymEngineStamp | null {
  if (!value || typeof value !== 'object') return null;
  const { version, schemaVersion, configVersion, catalogVersion, seed, cutoff, selfManagedAbs, adaptation:raw } = value as GymEngineStamp;
  const adaptation=raw===undefined ? undefined : readGymVolumeAdjustment(raw);
  if (adaptation===null) return null;
  return version==='gym-1.0.0' && schemaVersion===1 && /^gym-policy-(?:1(?:-compact)?|2)$/.test(configVersion) &&
    typeof catalogVersion==='string' && catalogVersion.length>0 && catalogVersion.length<=100 && Number.isSafeInteger(seed) &&
    typeof cutoff==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cutoff) &&
    Number.isFinite(Date.parse(cutoff)) && typeof selfManagedAbs==='boolean'
    ? { version, schemaVersion, configVersion, catalogVersion, seed, cutoff, selfManagedAbs, ...(adaptation ? { adaptation } : {}) } : null;
}
export type StrengthResult = { durationMs: number; difficulty?: number };
export const maxStrengthDurationMs = 30 * 86_400_000;

export function readStrengthSetup(input: unknown): StrengthSetup | null {
  if (!input || typeof input !== 'object') return null;
  const { mode, muscles, sharedGroup, engine } = input as StrengthSetup;
  const stamp = engine === undefined ? undefined : engineStamp(engine);
  if (stamp === null || stamp && mode !== 'AI Assisted' && mode !== 'Guided' || stamp?.adaptation && mode!=='AI Assisted') return null;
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
