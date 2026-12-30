import { useEffect, useState } from 'react';
import { customExercisePrefix, gymProfilePrefix, gymSettingsKey, uuid } from '../../../packages/user-sync/src/contract';
import { userStorage, userStorageChanged } from '../../sync/storage';
import type { Exercise } from './catalog';
import { muscleLabels } from './muscleMap';

export const exerciseEquipment = ['Bodyweight', 'Barbell', 'Dumbbell', 'Kettlebell', 'Cable', 'Machine', 'Resistance Band',
  'Exercise Ball', 'EZ Curl Bar', 'Foam Roller', 'Medicine Ball', 'Equipment unspecified'] as const;
export const exerciseTypes = ['Strength', 'Functional', 'Mobility', 'Cardio'] as const;
export const measurements = ['Weight + reps', 'Reps', 'Duration', 'Distance', 'Assistance + reps'] as const;
export const gymEquipment = exerciseEquipment.filter(type => type !== 'Bodyweight' && type !== 'Equipment unspecified');

export type CustomExercise = Exercise & { measurement: typeof measurements[number]; archived: boolean };
export type GymEquipment = { type: string; label: string; minKg?: number; maxKg?: number; stepKg?: number };
export type GymProfile = { id: string; name: string; complete: boolean; archived: boolean; equipment: GymEquipment[] };
type GymSettings = { enabled: boolean; current: string };

export const homeGymId = '16824304-7c22-4617-9b57-79ca2f6b8c86';
const defaults: GymProfile[] = [
  { id: homeGymId, name: 'Home', complete: false, archived: false, equipment: [] },
  { id: '2bcd541a-4137-4e85-96f6-4f3bd4bcfa15', name: 'Jungle', complete: false, archived: false, equipment: [] },
];

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid strength record');
  return value as Record<string, unknown>;
}

function label(value: unknown, limit = 80) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export function parseCustomExercise(id: string, source: unknown): CustomExercise {
  const item = object(source);
  const name = label(item.name);
  const hungarianName = label(item.hungarianName);
  const primary = label(item.primary);
  const equipment = exerciseEquipment.find(option => option === item.equipment);
  const type = exerciseTypes.find(option => option === item.type);
  const measurement = measurements.find(option => option === item.measurement);
  if (!uuid.test(id) || !name || !Object.hasOwn(muscleLabels, primary) || !equipment || !type || !measurement) {
    throw new Error('Enter a name, primary muscle, type, equipment and measurement.');
  }
  const secondary = Array.isArray(item.secondary) ? item.secondary : [];
  const instructions = label(item.instructions, 1200).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return { id: `custom:${id}`, name, ...(hungarianName ? { hungarianName } : {}), aliases: [], primaryMuscles: [primary],
    secondaryMuscles: Object.keys(muscleLabels).filter(muscle => muscle !== primary && secondary.includes(muscle)),
    equipment, type, measurement, archived: item.archived === true, difficulty: '', effort: '', instructions };
}

export function parseGymProfile(id: string, source: unknown): GymProfile {
  const item = object(source);
  const name = label(item.name);
  if (!uuid.test(id) || !name || !Array.isArray(item.equipment) || item.equipment.length > 50) {
    throw new Error('Enter a gym name and up to 50 pieces of equipment.');
  }
  const equipment = item.equipment.map(record => {
    const value = object(record);
    const type = gymEquipment.find(option => option === value.type);
    if (!type) throw new Error('Choose an equipment type for each item.');
    function kg(field: string, minimum: number) {
      const entry = value[field];
      if (entry === '' || entry === undefined) return undefined;
      const number = typeof entry === 'number' || typeof entry === 'string' ? Number(entry) : NaN;
      if (!Number.isFinite(number) || number < minimum || number > 2000) throw new Error('Check the equipment weights.');
      return number;
    }
    const minKg = kg('minKg', 0), maxKg = kg('maxKg', 0), stepKg = kg('stepKg', 0.01);
    if (minKg !== undefined && maxKg !== undefined && minKg > maxKg) throw new Error('Minimum weight exceeds maximum weight.');
    return { type, label: label(value.label), minKg, maxKg, stepKg };
  });
  return { id, name, complete: item.complete === true, archived: item.archived === true, equipment };
}

export function availableAtGym(exercise: Exercise, gym: GymProfile) {
  return exercise.equipment === 'Bodyweight' || gym.equipment.some(item => item.type === exercise.equipment);
}

function read<T>(key: string, parse: (id: string, value: unknown) => T, fallback?: T) {
  try {
    const raw = userStorage.getItem(key);
    return raw === null ? fallback : parse(key.slice(key.lastIndexOf('.') + 1), JSON.parse(raw));
  } catch { return fallback; }
}

function list<T>(prefix: string, parse: (id: string, value: unknown) => T) {
  return userStorage.keys().filter(key => key.startsWith(prefix)).flatMap(key => {
    const item = read(key, parse);
    return item ? [item] : [];
  });
}

export function readStrengthWorkspace() {
  const exercises = list(customExercisePrefix, parseCustomExercise);
  const savedGyms = list(gymProfilePrefix, parseGymProfile);
  const gyms = [...defaults.filter(gym => !savedGyms.some(saved => saved.id === gym.id)), ...savedGyms];
  const settings = read<GymSettings>(gymSettingsKey, (_, source) => {
    const item = object(source);
    return { enabled: item.enabled === true, current: label(item.current) };
  }) ?? { enabled: false, current: homeGymId };
  return { exercises, gyms, settings, currentGym: gyms.find(gym => gym.id === settings.current && !gym.archived) };
}

export function useStrengthWorkspace() {
  const [state, setState] = useState(readStrengthWorkspace);
  useEffect(() => {
    const refresh = () => setState(readStrengthWorkspace());
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, []);
  return state;
}

export function saveCustomExercise(id: string, source: unknown) {
  const exercise = parseCustomExercise(id, source);
  userStorage.setItem(customExercisePrefix + id, JSON.stringify({ name: exercise.name, hungarianName: exercise.hungarianName, primary: exercise.primaryMuscles[0],
    secondary: exercise.secondaryMuscles, equipment: exercise.equipment, type: exercise.type,
    measurement: exercise.measurement, instructions: exercise.instructions.join('\n'), archived: exercise.archived }));
}

export function saveGymProfile(id: string, source: unknown) {
  const gym = parseGymProfile(id, source);
  userStorage.setItem(gymProfilePrefix + id, JSON.stringify(gym));
}

export function saveGymSettings(settings: GymSettings) {
  userStorage.setItem(gymSettingsKey, JSON.stringify(settings));
}
