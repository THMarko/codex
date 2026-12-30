import type { Exercise } from './catalog';
import hungarianNames from './exercise-names.hu.json';

const names: Readonly<Record<string, string>> = hungarianNames;

const primaryTags: Readonly<Record<string, readonly string[]>> = {
  abdominals: ['has'],
  abductors: ['külső comb', 'comb', 'láb'],
  adductors: ['belső comb', 'comb', 'láb'],
  biceps: ['bicepsz', 'kar'],
  calves: ['vádli', 'láb'],
  chest: ['mell'],
  forearms: ['alkar', 'kar'],
  glutes: ['farizom', 'fenék', 'láb'],
  hamstrings: ['combhajlító', 'comb', 'láb'],
  lats: ['hát'],
  'lower back': ['derék', 'hát'],
  'middle back': ['hát'],
  neck: ['nyak'],
  obliques: ['oldalsó has', 'has'],
  tibialis: ['sípcsont', 'láb'],
  'hip flexors': ['csípő', 'láb'],
  quadriceps: ['combfeszítő', 'comb', 'láb'],
  shoulders: ['váll', 'delta'],
  traps: ['csuklya', 'hát'],
  triceps: ['tricepsz', 'kar'],
};

const upperChest = /incline.*(?:press|fly)|decline-push-up|feet-elevated-push-up|low-to-high-fly/;
const lowerChest = /decline.*(?:press|fly)|(?:^|-)incline-push-up$|high-to-low-fly/;

const rearShoulder = /rear delt|rear lateral|reverse (?:machine )?fly|bent.over low.pulley side lateral/i;

export const quickMuscleHashtags = [
  'láb', 'vádli', 'comb', 'mell', 'felsőmell', 'alsómell', 'hát', 'váll', 'has', 'bicepsz', 'tricepsz', 'alkar',
] as const;

export const muscleHashtagLabels = new Set([
  ...Object.values(primaryTags).flat(), 'felsőmell', 'alsómell', 'hátsó delta',
]);

export function exerciseHungarianName(exercise: Exercise) {
  return names[exercise.id] ?? exercise.hungarianName ?? exercise.name;
}

export function exerciseMuscleHashtags(exercise: Exercise) {
  const tags = exercise.primaryMuscles.flatMap(muscle => primaryTags[muscle] ?? []);
  if (exercise.id.startsWith('talktofit:') && exercise.primaryMuscles.includes('chest')) {
    const slug = exercise.id.slice('talktofit:'.length);
    if (upperChest.test(slug)) tags.unshift('felsőmell');
    if (lowerChest.test(slug)) tags.unshift('alsómell');
  }
  if (exercise.primaryMuscles.includes('shoulders') && rearShoulder.test(exercise.name)) tags.unshift('hátsó delta');
  return [...new Set(tags)];
}

export function hashtag(label: string) {
  return '#' + label.toLocaleLowerCase('hu-HU').normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
}
