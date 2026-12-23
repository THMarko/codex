import { readProfileHeartRate, type ProfileHeartRate } from './training/profileHeartRate';
import { userStorage } from './sync/storage';

export const profileKey = 'forth.training-profile';
export const equipmentOptions = [
  { id: 'dumbbells', label: 'Dumbbells' },
  { id: 'barbell', label: 'Barbell' },
  { id: 'weights', label: 'Weight plates' },
  { id: 'bands', label: 'Resistance bands' },
  { id: 'stationary-bike', label: 'Stationary bike' },
  { id: 'pool', label: 'Swimming pool' },
  { id: 'gym', label: 'Gym access' },
] as const;

type Equipment = typeof equipmentOptions[number]['id'];
type Availability = { weekday: number; minutes?: number };
export type TrainingProfile = {
  // ISO weekdays: Monday is 1, Sunday is 7. Omitted days are unavailable.
  availability: Availability[];
  equipment: Equipment[];
  constraints: string;
  heartRate?: ProfileHeartRate;
};

export function validTrainingMinutes(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 1440;
}

export function readTrainingProfile(): TrainingProfile | null {
  const raw = userStorage.getItem(profileKey);
  if (raw === null) return null;
  const record = JSON.parse(raw);
  if (record?.version !== 1 || !Array.isArray(record.availability) || !Array.isArray(record.equipment) || typeof record.constraints !== 'string') {
    throw new Error('Invalid training profile');
  }
  const seen = new Set<number>();
  const availability: Availability[] = [];
  for (const slot of record.availability) {
    if (!slot || !Number.isInteger(slot.weekday) || slot.weekday < 1 || slot.weekday > 7
      || (slot.minutes !== undefined && !validTrainingMinutes(slot.minutes))
      || seen.has(slot.weekday)) throw new Error('Invalid training availability');
    seen.add(slot.weekday);
    availability.push(slot.minutes === undefined ? { weekday: slot.weekday } : { weekday: slot.weekday, minutes: slot.minutes });
  }
  const heartRate = readProfileHeartRate(record.heartRate);
  return {
    availability: availability.sort((a, b) => a.weekday - b.weekday),
    equipment: equipmentOptions.filter(({ id }) => record.equipment.includes(id)).map(({ id }) => id),
    constraints: record.constraints,
    ...(heartRate ? { heartRate } : {}),
  };
}
