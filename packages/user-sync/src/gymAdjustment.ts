import { uuid } from './contract';
import { programLimits, programMeasurement, type ProgramDay, type ProgramMeasurement } from './strengthProgram';

export type GymSlot = { exerciseId: string; groupId: string; number: number };
export type GymReplacement = { exerciseId: string; name: string; equipment: string; measurement: ProgramMeasurement };
export type GymAddedExercise = GymReplacement & { id: string };
export const maxAddedGymExercises = 24;
export type GymAdjustments = { skipped: GymSlot[]; swaps: Record<string, GymReplacement>; order?: string[]; added?: GymAddedExercise[] };
export type GymAdjustment =
  | { kind: 'skip' | 'restore'; slot: GymSlot }
  | { kind: 'swap'; exerciseId: string; replacement: GymReplacement | null }
  | { kind: 'reorder'; order: string[] }
  | { kind: 'add'; exercise: GymAddedExercise };

export function gymSlot(value: unknown): GymSlot | null {
  if (!value || typeof value !== 'object') return null;
  const { exerciseId, groupId, number } = value as GymSlot;
  return typeof exerciseId === 'string' && typeof groupId === 'string' && Number.isInteger(number)
    ? { exerciseId, groupId, number } : null;
}

export function gymReplacement(value: unknown): GymReplacement | null {
  if (!value || typeof value !== 'object') return null;
  const { exerciseId, name, equipment, measurement } = value as GymReplacement;
  if (typeof exerciseId !== 'string' || !exerciseId.trim() || exerciseId.length > 200
    || typeof name !== 'string' || !name.trim() || name.length > 160
    || typeof equipment !== 'string' || !equipment.trim() || equipment.length > 80 || !programMeasurement(measurement)) return null;
  return { exerciseId, name, equipment, measurement };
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
  if (event.kind !== 'swap') return null;
  const exercise = day.exercises.find(item => item.id === event.exerciseId);
  const replacement = gymReplacement(event.replacement);
  if (!exercise || (event.replacement !== null && (!replacement || replacement.exerciseId === exercise.exerciseId))) return null;
  return { kind: 'swap', exerciseId: exercise.id, replacement };
}

export function gymAdjustments(baseDay: ProgramDay, value: unknown, actual: readonly GymSlot[]): GymAdjustments | null {
  if (!value || typeof value !== 'object') return null;
  const { skipped, swaps, order: requestedOrder, added: entries } = value as GymAdjustments;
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
  const changed = order?.some((id, index) => id !== day.exercises[index].id);
  return { skipped: slots, swaps: replacements, ...(changed ? { order } : {}), ...(added.length ? { added } : {}) };
}

export function applyGymAdjustment(day: ProgramDay, current: GymAdjustments | undefined, change: GymAdjustment,
  actual: readonly GymSlot[], completed: readonly string[]): GymAdjustments | null {
  const sessionDay = gymSessionDay(day, current?.added);
  const event = gymAdjustment(sessionDay, change);
  if (!event) return null;
  if (event.kind === 'add') {
    return gymAdjustments(day, { skipped: current?.skipped ?? [], swaps: current?.swaps ?? {},
      added: [...(current?.added ?? []), event.exercise], order: [event.exercise.id, ...(current?.order ?? sessionDay.exercises.map(exercise => exercise.id))] }, actual);
  }
  if (event.kind === 'reorder') {
    return gymAdjustments(day, { skipped: current?.skipped ?? [], swaps: current?.swaps ?? {}, order: event.order, added: current?.added }, actual);
  }
  if (completed.includes(event.kind === 'swap' ? event.exerciseId : event.slot.exerciseId)) return null;
  const skipped = current?.skipped ?? [];
  const swaps = { ...current?.swaps };
  if (event.kind === 'swap') {
    if (event.replacement) swaps[event.exerciseId] = event.replacement;
    else delete swaps[event.exerciseId];
    return gymAdjustments(day, { skipped, swaps, order: current?.order, added: current?.added }, actual);
  }
  const key = gymSetKey(event.slot);
  const next = skipped.filter(slot => gymSetKey(slot) !== key);
  if (event.kind === 'skip') next.push(event.slot);
  return gymAdjustments(day, { skipped: next, swaps, order: current?.order, added: current?.added }, actual);
}

export function orderedGymExercises(day: ProgramDay, order?: readonly string[]) {
  if (!order) return day.exercises;
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...day.exercises].sort((first, second) => (positions.get(first.id) ?? order.length) - (positions.get(second.id) ?? order.length));
}

export function sameGymReplacement(first?: GymReplacement, second?: GymReplacement) {
  return first?.exerciseId === second?.exerciseId && first?.name === second?.name
    && first?.equipment === second?.equipment && first?.measurement === second?.measurement;
}
