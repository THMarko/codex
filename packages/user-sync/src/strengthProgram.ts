import { uuid } from './contract';

export const programMeasurements = ['Reps', 'Weight + reps', 'Assistance + reps', 'Duration', 'Distance'] as const;
export const programSetTypes = ['Warm-up', 'Working', 'Drop', 'Superset', 'Rest-pause'] as const;
export const programPriorities = ['Primary', 'Accessory'] as const;
export const programLimits = { days: 14, exercises: 24, sets: 12, bytes: 256_000 } as const;
export type ProgramMeasurement = typeof programMeasurements[number];
export type PlannedSets = {
  id: string; type: typeof programSetTypes[number]; count: number; minimum?: number; maximum?: number;
  loadKg?: number; restSeconds?: number;
};
export type PlannedExercise = {
  id: string; exerciseId: string; name: string; equipment: string; measurement: ProgramMeasurement;
  priority: typeof programPriorities[number]; sets: PlannedSets[];
};
export type ProgramDay = { id: string; name: string; exercises: PlannedExercise[] };
export const strengthGoals = ['Build muscle', 'Build strength', 'Muscular endurance', 'Athletic performance', 'Personal record'] as const;
export const strengthSplits = ['Full body', 'Upper / Lower', 'Push / Pull / Legs'] as const;
export type StrengthGoal = typeof strengthGoals[number];
export type StrengthSplit = typeof strengthSplits[number];
export type StrengthGeneration = {
  version: string; generatedAt: string; goals: (StrengthGoal | 'Weight management' | 'General fitness')[]; split: StrengthSplit; edited?: true;
};
export type ProgramDraft = { name: string; days: ProgramDay[]; generation?: StrengthGeneration };
export type ProgramVersion = { programId: string; revision: number; savedAt: string; draft: ProgramDraft };
export type ProgramChange = { programId: string; operationId: string; baseRevision: number; draft: ProgramDraft };
export type StrengthRotation = { program: ProgramVersion; selectionRevision: number; nextDayId: string };
export type RotationSelection = { programId: string; programRevision: number; baseSelection: number };

export function parseRotationSelection(value: unknown): RotationSelection {
  const selection = value as RotationSelection | null;
  if (!selection || typeof selection.programId !== 'string' || !uuid.test(selection.programId) ||
    !integer(selection.programRevision, 1, 2147483647) || !integer(selection.baseSelection, 0, 2147483646)) {
    throw new Error('Choose a saved strength program version.');
  }
  return { programId: selection.programId, programRevision: selection.programRevision, baseSelection: selection.baseSelection };
}

export function programMeasurement(value: unknown): value is ProgramMeasurement {
  return programMeasurements.some(option => option === value);
}

function text(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit;
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function items(value: unknown, limit: number): value is { id: string }[] {
  return Array.isArray(value) && value.length > 0 && value.length <= limit &&
    value.every(item => item && typeof item.id === 'string' && uuid.test(item.id)) &&
    new Set(value.map(item => item.id.toLowerCase())).size === value.length;
}

function readGeneration(value: unknown): StrengthGeneration {
  const generation = value as StrengthGeneration | null;
  const choices = generation?.version==='strength-plan-3' ? [...strengthGoals,'Weight management','General fitness'] : strengthGoals;
  if (!generation || typeof generation.version !== 'string' || !/^strength-plan-[0-9]+$/.test(generation.version)
    || generation.version.length > 32 || typeof generation.generatedAt !== 'string'
    || !Number.isFinite(Date.parse(generation.generatedAt)) || new Date(generation.generatedAt).toISOString() !== generation.generatedAt
    || !Array.isArray(generation.goals) || generation.goals.length < 1 || generation.goals.length > choices.length
    || new Set(generation.goals).size !== generation.goals.length || !Array.from(generation.goals).every(goal => (choices as readonly string[]).includes(goal))
    || !strengthSplits.includes(generation.split) || (generation.edited !== undefined && generation.edited !== true)) {
    throw new Error('The generated program metadata is invalid.');
  }
  return { version: generation.version, generatedAt: generation.generatedAt, goals: [...generation.goals], split: generation.split,
    ...(generation.edited ? { edited: true } : {}) };
}

export function parseProgramDraft(input: unknown): ProgramDraft {
  const draft = input as ProgramDraft | null;
  if (!draft || !text(draft.name, 100)) throw new Error('Enter a program name.');
  if (!items(draft.days, programLimits.days)) throw new Error('Add at least one workout day.');
  return { name: draft.name.trim(), ...(draft.generation === undefined ? {} : { generation: readGeneration(draft.generation) }), days: draft.days.map(day => {
    if (!text(day.name, 80) || !items(day.exercises, programLimits.exercises)) {
      throw new Error('Name each workout day and add at least one exercise to it.');
    }
    return { id: day.id, name: day.name.trim(), exercises: day.exercises.map(exercise => {
      if (!text(exercise.exerciseId, 200) || !text(exercise.name, 160) || !text(exercise.equipment, 80) ||
        !programMeasurement(exercise.measurement) || !programPriorities.includes(exercise.priority) ||
        !items(exercise.sets, programLimits.sets)) throw new Error('Choose an exercise, measurement, priority and at least one set group.');
      const timed = exercise.measurement === 'Duration';
      const distance = exercise.measurement === 'Distance';
      const supportsLoad = exercise.measurement === 'Weight + reps' || exercise.measurement === 'Assistance + reps';
      const maximumTarget = timed ? 3600 : distance ? 100_000 : 500;
      const sets = exercise.sets.map(set => {
        if (!programSetTypes.includes(set.type) || !integer(set.count, 1, 30) ||
          !integer(set.minimum, 1, maximumTarget) ||
          (set.maximum !== undefined && !integer(set.maximum, set.minimum, maximumTarget)) ||
          ((timed || distance) && set.maximum !== undefined) || !integer(set.restSeconds, 0, 1800) ||
          (set.loadKg !== undefined && (!supportsLoad || typeof set.loadKg !== 'number' ||
            !Number.isFinite(set.loadKg) || set.loadKg < 0 || set.loadKg > 2000))) {
          throw new Error(`Check the set targets and rest for ${exercise.name}.`);
        }
        return { id: set.id, type: set.type, count: set.count, minimum: set.minimum, maximum: set.maximum,
          loadKg: set.loadKg, restSeconds: set.restSeconds };
      });
      return { id: exercise.id, exerciseId: exercise.exerciseId, name: exercise.name.trim(), equipment: exercise.equipment.trim(),
        measurement: exercise.measurement, priority: exercise.priority, sets };
    }) };
  }) };
}

export function prepareProgramRestore(previous:ProgramVersion, latest:ProgramVersion, operationId:string):ProgramChange {
  if (previous.programId!==latest.programId || !Number.isSafeInteger(previous.revision) ||
    previous.revision<1 || previous.revision>=latest.revision) throw new RangeError('Choose an earlier version of this program.');
  return parseProgramChange({programId:latest.programId,baseRevision:latest.revision,operationId,draft:previous.draft});
}

export function parseProgramChange(value: unknown): ProgramChange {
  const change = value as ProgramChange | null;
  if (!change || typeof change.programId !== 'string' || !uuid.test(change.programId) ||
    typeof change.operationId !== 'string' || !uuid.test(change.operationId) || !integer(change.baseRevision, 0, 2147483646)) {
    throw new Error('This program edit is invalid.');
  }
  return { programId: change.programId, operationId: change.operationId, baseRevision: change.baseRevision,
    draft: parseProgramDraft(change.draft) };
}
