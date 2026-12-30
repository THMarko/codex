import type { Exercise } from './catalog';
import hungarianNames from './exercise-names.hu.json';

const catalogPrefix = 'free-exercise-db:';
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
  quadriceps: ['combfeszítő', 'comb', 'láb'],
  shoulders: ['váll', 'delta'],
  traps: ['csuklya', 'hát'],
  triceps: ['tricepsz', 'kar'],
};

const chestAngles: Readonly<Record<string, string>> = Object.fromEntries([
  ...[
    'Barbell_Incline_Bench_Press_-_Medium_Grip', 'Hammer_Grip_Incline_DB_Bench_Press', 'Incline_Cable_Chest_Press',
    'Incline_Cable_Flye', 'Incline_Dumbbell_Bench_With_Palms_Facing_In', 'Incline_Dumbbell_Flyes',
    'Incline_Dumbbell_Flyes_-_With_A_Twist', 'Incline_Dumbbell_Press', 'Leverage_Incline_Chest_Press',
    'Low_Cable_Crossover', 'Smith_Machine_Incline_Bench_Press', 'Decline_Push-Up', 'Push-Ups_With_Feet_Elevated',
  ].map(id => [id, 'felsőmell']),
  ...[
    'Cable_Crossover', 'Decline_Barbell_Bench_Press', 'Decline_Dumbbell_Bench_Press', 'Decline_Dumbbell_Flyes',
    'Decline_Smith_Press', 'Dips_-_Chest_Version', 'Leverage_Decline_Chest_Press', 'Single-Arm_Cable_Crossover',
    'Smith_Machine_Decline_Press', 'Wide-Grip_Decline_Barbell_Bench_Press', 'Incline_Push-Up',
    'Incline_Push-Up_Medium', 'Incline_Push-Up_Reverse_Grip', 'Incline_Push-Up_Wide',
  ].map(id => [id, 'alsómell']),
]);

const rearShoulder = /rear delt|rear lateral|reverse (?:machine )?fly|bent.over low.pulley side lateral/i;

export const quickMuscleHashtags = [
  'láb', 'vádli', 'comb', 'mell', 'felsőmell', 'alsómell', 'hát', 'váll', 'has', 'bicepsz', 'tricepsz', 'alkar',
] as const;

export const muscleHashtagLabels = new Set([
  ...Object.values(primaryTags).flat(), 'felsőmell', 'alsómell', 'hátsó delta',
]);

export function exerciseHungarianName(exercise: Exercise) {
  if (exercise.id.startsWith(catalogPrefix)) {
    return names[exercise.id.slice(catalogPrefix.length)] ?? exercise.name;
  }
  return exercise.hungarianName ?? exercise.name;
}

export function exerciseMuscleHashtags(exercise: Exercise) {
  const tags = exercise.primaryMuscles.flatMap(muscle => primaryTags[muscle] ?? []);
  if (exercise.id.startsWith(catalogPrefix)) {
    const chestAngle = exercise.primaryMuscles.includes('chest') && chestAngles[exercise.id.slice(catalogPrefix.length)];
    if (chestAngle) tags.unshift(chestAngle);
    if (exercise.primaryMuscles.includes('shoulders') && rearShoulder.test(exercise.name)) tags.unshift('hátsó delta');
  }
  return [...new Set(tags)];
}

export function hashtag(label: string) {
  return '#' + label.toLocaleLowerCase('hu-HU').normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
}
