import { useEffect, useState } from 'react';
import { gymTemplatePrefix, uuid } from '../../../packages/user-sync/src/contract';
import { gymSessionDay, orderedGymExercises } from '../../../packages/user-sync/src/gymAdjustment';
import { gymSetLoad, gymSetType } from '../../../packages/user-sync/src/gymSet';
import { parseProgramDraft, programLimits, type PlannedExercise, type PlannedSets, type ProgramDraft } from '../../../packages/user-sync/src/strengthProgram';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { userStorage, userStorageChanged } from '../../sync/storage';

export type GymTemplate = { id: string; revision: string; savedAt: string; draft: ProgramDraft };

export function readGymTemplates(): GymTemplate[] {
  return userStorage.keys().filter(key => key.startsWith(gymTemplatePrefix)).flatMap(key => {
    try {
      const raw = JSON.parse(userStorage.getItem(key) ?? 'null') as GymTemplate | null;
      if (!raw || key !== gymTemplatePrefix + raw.id || !uuid.test(raw.id) || !uuid.test(raw.revision)
        || typeof raw.savedAt !== 'string' || !Number.isFinite(Date.parse(raw.savedAt))) return [];
      const draft = parseProgramDraft(raw.draft);
      return draft.days.length === 1 ? [{ ...raw, draft }] : [];
    } catch { return []; }
  }).sort((left, right) => right.savedAt.localeCompare(left.savedAt));
}

export function useGymTemplates() {
  const [templates, setTemplates] = useState(readGymTemplates);
  useEffect(() => {
    const update = () => setTemplates(readGymTemplates());
    window.addEventListener(userStorageChanged, update);
    update();
    return () => window.removeEventListener(userStorageChanged, update);
  }, []);
  return templates;
}

export function saveGymTemplate(draft: ProgramDraft, id: string = crypto.randomUUID()) {
  const normalized = parseProgramDraft(draft);
  if (normalized.days.length !== 1) throw new Error('A workout template has one workout day.');
  userStorage.setItem(gymTemplatePrefix + id, JSON.stringify({
    id, revision: crypto.randomUUID(), savedAt: new Date().toISOString(), draft: normalized,
  } satisfies GymTemplate));
  return id;
}

export function templateFromRecordedSets(session: WorkoutDraft, name: string): ProgramDraft {
  if (!session.gymWorkout || !session.gymSets?.length) {
    throw new Error('Record at least one set before saving a workout template.');
  }
  const day = gymSessionDay(session.gymWorkout.day, session.gymAdjustments?.added);
  const exercises: PlannedExercise[] = [];
  for (const exercise of orderedGymExercises(day, session.gymAdjustments?.order)) {
    let block: PlannedExercise | undefined;
    const recorded = session.gymSets.filter(set => set.exerciseId === exercise.id).sort((left, right) =>
      exercise.sets.findIndex(group => group.id === left.groupId) -
      exercise.sets.findIndex(group => group.id === right.groupId) || left.number - right.number);
    for (const set of recorded) {
      const group = exercise.sets.find(item => item.id === set.groupId);
      if (!group) continue;
      const performed = set.replacement ?? exercise;
      const measurement = performed.measurement;
      const recordedType = gymSetType(group, set);
      const type = recordedType === 'Failure' ? group.type : recordedType;
      const loadKg = gymSetLoad(measurement) ? set.loadKg : undefined;
      const minimum = set.value ?? (measurement === 'Duration' ? 30 : measurement === 'Distance' ? 100 : 8);
      const restSeconds = group.restSeconds ?? 0;
      const sameExercise = block?.exerciseId === performed.exerciseId && block.measurement === measurement;
      const previous = sameExercise ? block?.sets.at(-1) : undefined;
      if (previous && previous.count < 30 && previous.type === type && previous.minimum === minimum &&
        previous.loadKg === loadKg && previous.restSeconds === restSeconds) {
        previous.count++;
        continue;
      }
      if (!block || !sameExercise || block.sets.length === programLimits.sets) {
        block = { ...performed, id: crypto.randomUUID(), priority: exercise.priority, sets: [] };
        exercises.push(block);
      }
      block.sets.push({ id: crypto.randomUUID(), count: 1, type, minimum, loadKg, restSeconds });
    }
  }
  if (exercises.length > programLimits.exercises) {
    throw new Error('This workout exceeds the template limit. The recorded workout can still be saved.');
  }
  return parseProgramDraft({
    name, days: [{ id: crypto.randomUUID(), name: name.trim().slice(0, 80).trimEnd(), exercises }],
  });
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
        id: crypto.randomUUID(), type: group.type, count: Math.min(matches.length, 30),
        minimum: measurement === 'Duration' ? 30 : measurement === 'Distance' ? 100 : 8,
        restSeconds: group.restSeconds ?? 0,
      }];
    });
    return [{ ...exercise, ...(replacement ?? {}), id: crypto.randomUUID(), sets }];
  });
  return parseProgramDraft({
    name: session.title, days: [{ id: crypto.randomUUID(), name: workoutDay.name.slice(0, 80).trimEnd(), exercises }],
  });
}
