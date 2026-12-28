import { parseProgramDraft, type ProgramDraft } from './strengthProgram';

export type GroupAssetKind = 'program' | 'template';
export type GroupAsset = {
  id: string; kind: GroupAssetKind; revision: number; draft: ProgramDraft; mine: boolean; publishedAt: string;
  acceptedRevision: number | null; privateProgramId: string | null;
};
export type LeaguePeriod = 'week' | 'month';
export type LeagueEntry = {
  id: string; name: string; mine: boolean; rank: number | null; status: 'Calibrating' | 'Insufficient data' | 'Scored';
  score?: number; components?: { strength: number; consistency: number; capacity: number; goal: number };
};
export type LeagueBoard = {
  starts: string; endsBefore: string; ongoing: boolean; version: string; entries: LeagueEntry[];
  preferences: { name: string; weekly: number; goal: number } | null;
};

export function sharedProgramDraft(raw: unknown, kind: GroupAssetKind, assetId: string, catalog: ReadonlySet<string>): ProgramDraft {
  const draft = parseProgramDraft(raw);
  if (kind === 'template' && draft.days.length !== 1) throw new Error('A shared template must contain one workout.');
  const aliases = new Map<string, string>();
  return {
    name: draft.name,
    days: draft.days.map(day => ({
      ...day,
      exercises: day.exercises.map(exercise => {
        const exerciseId = catalog.has(exercise.exerciseId) ? exercise.exerciseId
          : aliases.get(exercise.exerciseId) ?? `shared:${assetId}:${exercise.id}`;
        aliases.set(exercise.exerciseId, exerciseId);
        return { ...exercise, exerciseId, sets: exercise.sets.map(set => ({
          id: set.id, type: set.type, count: set.count, minimum: set.minimum, maximum: set.maximum, restSeconds: set.restSeconds,
        })) };
      }),
    })),
  };
}
