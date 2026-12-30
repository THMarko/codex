import { uuid } from './contract';
import { programLimits, programMeasurement, type ProgramDay, type ProgramMeasurement } from './strengthProgram';

export type GymSlot = { exerciseId: string; groupId: string; number: number };
export type GymReplacement = { exerciseId: string; name: string; equipment: string; measurement: ProgramMeasurement;
  dose?: { count:number; minimum:number; maximum:number; loadKg?:number } };
export type GymAddedExercise = GymReplacement & { id: string };
export const maxAddedGymExercises = 24;
export type GymAdjustments = { skipped: GymSlot[]; swaps: Record<string, GymReplacement>; order?: string[]; added?: GymAddedExercise[]; skippedExercises?: string[] };
export type GymAdjustment =
  | { kind: 'skip' | 'restore'; slot: GymSlot }
  | { kind: 'swap'; exerciseId: string; replacement: GymReplacement | null }
  | { kind: 'reorder'; order: string[] }
  | { kind: 'skip-exercise' | 'restore-exercise'; exerciseId: string }
  | { kind: 'add'; exercise: GymAddedExercise };

export function gymSlot(value: unknown): GymSlot | null {
  if (!value || typeof value !== 'object') return null;
  const { exerciseId, groupId, number } = value as GymSlot;
  return typeof exerciseId === 'string' && typeof groupId === 'string' && Number.isInteger(number)
    ? { exerciseId, groupId, number } : null;
}

export function gymReplacement(value: unknown): GymReplacement | null {
  if (!value || typeof value !== 'object') return null;
  const { exerciseId, name, equipment, measurement, dose } = value as GymReplacement;
  if (typeof exerciseId !== 'string' || !exerciseId.trim() || exerciseId.length > 200
    || typeof name !== 'string' || !name.trim() || name.length > 160
    || typeof equipment !== 'string' || !equipment.trim() || equipment.length > 80 || !programMeasurement(measurement)) return null;
  if (dose !== undefined && (!dose || typeof dose!=='object' || Object.keys(dose).some(key=>!['count','minimum','maximum','loadKg'].includes(key))
    || !['Reps','Weight + reps'].includes(measurement) || !Number.isInteger(dose.count) || dose.count<2 || dose.count>4
    || !Number.isInteger(dose.minimum) || !Number.isInteger(dose.maximum) || dose.minimum<5 || dose.maximum>20 || dose.maximum<dose.minimum
    || dose.loadKg!==undefined && (measurement!=='Weight + reps' || !Number.isFinite(dose.loadKg) || dose.loadKg<=0 || dose.loadKg>2000))) return null;
  return { exerciseId, name, equipment, measurement, ...(dose ? {dose:{count:dose.count,minimum:dose.minimum,maximum:dose.maximum,
    ...(dose.loadKg===undefined?{}:{loadKg:dose.loadKg})}} : {}) };
}

function addedExercise(value: unknown): GymAddedExercise | null {
  const item = value as Partial<GymAddedExercise> | null;
  const exercise = gymReplacement(value);
  if (!exercise || typeof item?.id !== 'string' || !uuid.test(item.id)) return null;
  return { id: item.id.toLowerCase(), ...exercise };
}

export function gymAddedExercises(day: ProgramDay, value: unknown): GymAddedExercise[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxAddedGymExercises) return null;
  const ids = new Set(day.exercises.map(exercise => exercise.id.toLowerCase()));
  const added: GymAddedExercise[] = [];
  for (const entry of value) {
    const exercise = addedExercise(entry);
    if (!exercise || ids.has(exercise.id)) return null;
    ids.add(exercise.id);
    added.push(exercise);
  }
  return added;
}

export function gymSessionDay(day: ProgramDay, added?: readonly GymAddedExercise[]): ProgramDay {
  if (!added?.length) return day;
  return {
    ...day,
    exercises: [...day.exercises, ...added.map(exercise => ({
      ...exercise, priority: 'Accessory' as const, sets: [{ id: exercise.id, type: 'Working' as const, count: 0 }],
    }))],
  };
}

export function gymSetKey({ exerciseId, groupId, number }: GymSlot) {
  return `${exerciseId}/${groupId}/${number}`;
}

function plannedSlot(day: ProgramDay, slot: GymSlot) {
  const group = day.exercises.find(exercise => exercise.id === slot.exerciseId)?.sets.find(set => set.id === slot.groupId);
  return !!group && slot.number >= 1 && slot.number <= group.count;
}

function exerciseOrder(day: ProgramDay, value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length !== day.exercises.length) return null;
  const ids = new Set(day.exercises.map(exercise => exercise.id));
  return Array.from(value).every(id => ids.delete(id)) ? [...value] : null;
}

export function gymAdjustment(day: ProgramDay, value: unknown, allowEarlierOrder = false): GymAdjustment | null {
  if (!value || typeof value !== 'object') return null;
  const event = value as GymAdjustment;
  if (event.kind === 'skip' || event.kind === 'restore') {
    const slot = gymSlot(event.slot);
    return slot && plannedSlot(day, slot) ? { kind: event.kind, slot } : null;
  }
  if (event.kind === 'add') {
    const exercise = addedExercise(event.exercise);
    return exercise && !day.exercises.some(item => item.id.toLowerCase() === exercise.id) ? { kind: 'add', exercise } : null;
  }
  if (event.kind === 'reorder') {
    const order = exerciseOrder(day, event.order) ?? (allowEarlierOrder && Array.isArray(event.order)
      && event.order.length <= programLimits.exercises + maxAddedGymExercises
      && Array.from(event.order).every(id => typeof id === 'string' && uuid.test(id))
      && new Set(event.order.map(id => id.toLowerCase())).size === event.order.length ? [...event.order] : null);
    return order ? { kind: 'reorder', order } : null;
  }
  if (event.kind === 'skip-exercise' || event.kind === 'restore-exercise') {
    return day.exercises.some(exercise => exercise.id === event.exerciseId) ? { kind: event.kind, exerciseId: event.exerciseId } : null;
  }
  if (event.kind !== 'swap') return null;
  const exercise = day.exercises.find(item => item.id === event.exerciseId);
  const replacement = gymReplacement(event.replacement);
  if (!exercise || (event.replacement !== null && (!replacement || replacement.exerciseId === exercise.exerciseId))) return null;
  return { kind: 'swap', exerciseId: exercise.id, replacement };
}

export function gymAdjustments(baseDay: ProgramDay, value: unknown, actual: readonly GymSlot[]): GymAdjustments | null {
  if (!value || typeof value !== 'object') return null;
  const { skipped, swaps, order: requestedOrder, added: entries, skippedExercises: excluded } = value as GymAdjustments;
  const added = gymAddedExercises(baseDay, entries);
  if (!added) return null;
  const day = gymSessionDay(baseDay, added);
  if (!Array.isArray(skipped) || skipped.length > 8640 || !swaps || typeof swaps !== 'object' || Array.isArray(swaps)) return null;
  const occupied = new Set(actual.map(gymSetKey));
  const slots: GymSlot[] = [];
  for (const value of skipped) {
    const slot = gymSlot(value);
    if (!slot || !plannedSlot(day, slot) || occupied.has(gymSetKey(slot))) return null;
    occupied.add(gymSetKey(slot));
    slots.push(slot);
  }
  const replacements: GymAdjustments['swaps'] = {};
  for (const exercise of day.exercises) {
    if (!Object.hasOwn(swaps, exercise.id)) continue;
    const event = gymAdjustment(day, { kind: 'swap', exerciseId: exercise.id, replacement: swaps[exercise.id] });
    if (event?.kind !== 'swap' || !event.replacement) return null;
    replacements[exercise.id] = event.replacement;
  }
  if (Object.keys(swaps).length !== Object.keys(replacements).length) return null;
  const order = requestedOrder === undefined ? undefined : exerciseOrder(day, requestedOrder);
  if (order === null) return null;
  if (excluded !== undefined && (!Array.isArray(excluded) || excluded.length > day.exercises.length ||
    new Set(excluded).size !== excluded.length || !Array.from(excluded).every(id => day.exercises.some(exercise => exercise.id === id)))) return null;
  const changed = order?.some((id, index) => id !== day.exercises[index].id);
  return { skipped: slots, swaps: replacements, ...(changed ? { order } : {}), ...(added.length ? { added } : {}), ...(excluded?.length ? { skippedExercises: excluded } : {}) };
}

export function applyGymAdjustment(day: ProgramDay, current: GymAdjustments | undefined, change: GymAdjustment,
  actual: readonly GymSlot[], completed: readonly string[]): GymAdjustments | null {
  const previous = current ?? { skipped: [], swaps: {} };
  const sessionDay = gymSessionDay(day, previous.added);
  const event = gymAdjustment(sessionDay, change);
  if (!event) return null;
  if (event.kind === 'add') {
    return gymAdjustments(day, { ...previous, added: [...(previous.added ?? []), event.exercise],
      order: [event.exercise.id, ...(previous.order ?? sessionDay.exercises.map(exercise => exercise.id))] }, actual);
  }
  if (event.kind === 'reorder') return gymAdjustments(day, { ...previous, order: event.order }, actual);
  const exerciseId = 'exerciseId' in event ? event.exerciseId : event.slot.exerciseId;
  if (completed.includes(exerciseId)) return null;
  if (event.kind === 'skip-exercise' || event.kind === 'restore-exercise') {
    const rest = (previous.skippedExercises ?? []).filter(id => id !== exerciseId);
    return gymAdjustments(day, { ...previous,
      skippedExercises: event.kind === 'skip-exercise' ? [...rest, exerciseId] : rest }, actual);
  }
  if (previous.skippedExercises?.includes(exerciseId)) return null;
  if (event.kind === 'swap') {
    const swaps = { ...previous.swaps };
    if (event.replacement) swaps[exerciseId] = event.replacement;
    else delete swaps[exerciseId];
    return gymAdjustments(day, { ...previous, swaps }, actual);
  }
  if (!('slot' in event)) return null;
  const key = gymSetKey(event.slot);
  const skipped = previous.skipped.filter(slot => gymSetKey(slot) !== key);
  if (event.kind === 'skip') skipped.push(event.slot);
  return gymAdjustments(day, { ...previous, skipped }, actual);
}

export function orderedGymExercises(day: ProgramDay, order?: readonly string[]) {
  if (!order) return day.exercises;
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...day.exercises].sort((first, second) => (positions.get(first.id) ?? order.length) - (positions.get(second.id) ?? order.length));
}

export function sameGymReplacement(first?: GymReplacement, second?: GymReplacement) {
  return first?.exerciseId === second?.exerciseId && first?.name === second?.name
    && first?.equipment === second?.equipment && first?.measurement === second?.measurement
    && first?.dose?.count === second?.dose?.count && first?.dose?.minimum === second?.dose?.minimum
    && first?.dose?.maximum === second?.dose?.maximum && first?.dose?.loadKg === second?.dose?.loadKg;
}
