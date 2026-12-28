import { useEffect, useState } from 'react';
import { gymTemplatePrefix, uuid } from '../../../packages/user-sync/src/contract';
import { gymSessionDay, orderedGymExercises } from '../../../packages/user-sync/src/gymAdjustment';
import { parseProgramDraft, type PlannedSets, type ProgramDraft } from '../../../packages/user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { userStorage, userStorageChanged } from '../../sync/storage';

export type GymTemplate = { id: string; revision: string; savedAt: string; draft: ProgramDraft; archived?: true };

export function readGymTemplates(includeArchived = false): GymTemplate[] {
  return userStorage.keys().filter(key => key.startsWith(gymTemplatePrefix)).flatMap(key => {
    try {
      const raw = JSON.parse(userStorage.getItem(key) ?? 'null') as GymTemplate | null;
      if (!raw || key !== gymTemplatePrefix + raw.id || !uuid.test(raw.id) || !uuid.test(raw.revision)
        || typeof raw.savedAt !== 'string' || !Number.isFinite(Date.parse(raw.savedAt))) return [];
      const draft = parseProgramDraft(raw.draft);
      return draft.days.length === 1 && (includeArchived || raw.archived !== true) ? [{ ...raw, draft }] : [];
    } catch { return []; }
  }).sort((left, right) => right.savedAt.localeCompare(left.savedAt));
}

export function useGymTemplates(includeArchived = false) {
  const [templates, setTemplates] = useState(() => readGymTemplates(includeArchived));
  useEffect(() => {
    const update = () => setTemplates(readGymTemplates(includeArchived));
    window.addEventListener(userStorageChanged, update);
    update();
    return () => window.removeEventListener(userStorageChanged, update);
  }, [includeArchived]);
  return templates;
}

export function archiveGymTemplate(id: string, archive: boolean) {
  const template = readGymTemplates(true).find(item => item.id === id);
  if (!template) throw new Error('This template is unavailable.');
  userStorage.setItem(gymTemplatePrefix + id, JSON.stringify({ ...template, archived: archive ? true : undefined }));
}

export function removeGymTemplate(id: string) {
  if (!uuid.test(id)) throw new Error('This template is unavailable.');
  userStorage.removeItem(gymTemplatePrefix + id);
}

export function saveGymTemplate(draft: ProgramDraft, id: string = crypto.randomUUID()) {
  const normalized = parseProgramDraft(draft);
  if (normalized.days.length !== 1) throw new Error('A workout template has one workout day.');
  userStorage.setItem(gymTemplatePrefix + id, JSON.stringify({
    id, revision: crypto.randomUUID(), savedAt: new Date().toISOString(), draft: normalized,
  } satisfies GymTemplate));
}

export function templateFromGymWorkout(session: WorkoutDraft): ProgramDraft {
  if (session.status !== 'completed' || !session.gymWorkout || !session.gymSets?.length) {
    throw new Error('Finish a workout with at least one recorded set first.');
  }
  const baseDay = session.gymWorkout.day;
  const order = session.gymAdjustments?.order;
  const workoutDay = gymSessionDay(baseDay, session.gymAdjustments?.added);
  const actual = session.gymSets;
  const exercises = orderedGymExercises(workoutDay, order).flatMap(exercise => {
    const replacement = session.gymAdjustments?.swaps[exercise.id];
    const performed = actual.filter(set => set.exerciseId === exercise.id &&
      (replacement ? set.replacement?.exerciseId === replacement.exerciseId : !set.replacement));
    if ((replacement || !exercise.sets[0].count) && !performed.length) return [];
    const measurement = replacement?.measurement ?? exercise.measurement;
    const sets: PlannedSets[] = exercise.sets.flatMap(group => {
      if (!replacement && group.count > 0) return [{ ...group, id: crypto.randomUUID() }];
      const matches = performed.filter(set => set.groupId === group.id);
      const set = matches.at(-1);
      if (!set) return [];
      return [{
        id: crypto.randomUUID(), type: group.type, count: Math.min(matches.length, 30), minimum: set.value,
        ...((measurement === 'Weight + reps' || measurement === 'Assistance + reps') && set.loadKg !== undefined
          ? { loadKg: set.loadKg } : {}),
        restSeconds: group.restSeconds ?? 0,
      }];
    });
    return [{ ...exercise, ...(replacement ?? {}), id: crypto.randomUUID(), sets }];
  });
  return parseProgramDraft({
    name: session.title, days: [{ id: crypto.randomUUID(), name: workoutDay.name, exercises }],
  });
}
