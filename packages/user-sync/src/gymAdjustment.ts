import { programMeasurement, type ProgramDay, type ProgramMeasurement } from './strengthProgram';

export type GymSlot = { exerciseId: string; groupId: string; number: number };
export type GymReplacement = { exerciseId: string; name: string; equipment: string; measurement: ProgramMeasurement };
export type GymAdjustments = { skipped: GymSlot[]; swaps: Record<string, GymReplacement>; order?: string[] };
export type GymAdjustment =
  | { kind: 'skip' | 'restore'; slot: GymSlot }
  | { kind: 'swap'; exerciseId: string; replacement: GymReplacement | null }
  | { kind: 'reorder'; order: string[] };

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

export function gymAdjustment(day: ProgramDay, value: unknown): GymAdjustment | null {
  if (!value || typeof value !== 'object') return null;
  const event = value as GymAdjustment;
  if (event.kind === 'skip' || event.kind === 'restore') {
    const slot = gymSlot(event.slot);
    return slot && plannedSlot(day, slot) ? { kind: event.kind, slot } : null;
  }
  if (event.kind === 'reorder') {
    const order = exerciseOrder(day, event.order);
    return order ? { kind: 'reorder', order } : null;
  }
  if (event.kind !== 'swap') return null;
  const exercise = day.exercises.find(item => item.id === event.exerciseId);
  const replacement = gymReplacement(event.replacement);
  if (!exercise || (event.replacement !== null && (!replacement || replacement.exerciseId === exercise.exerciseId))) return null;
  return { kind: 'swap', exerciseId: exercise.id, replacement };
}

export function gymAdjustments(day: ProgramDay, value: unknown, actual: readonly GymSlot[]): GymAdjustments | null {
  if (!value || typeof value !== 'object') return null;
  const { skipped, swaps, order: requestedOrder } = value as GymAdjustments;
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
  return { skipped: slots, swaps: replacements, ...(changed ? { order } : {}) };
}

export function applyGymAdjustment(day: ProgramDay, current: GymAdjustments | undefined, change: GymAdjustment,
  actual: readonly GymSlot[], completed: readonly string[]): GymAdjustments | null {
  const event = gymAdjustment(day, change);
  if (!event) return null;
  if (event.kind === 'reorder') {
    return gymAdjustments(day, { skipped: current?.skipped ?? [], swaps: current?.swaps ?? {}, order: event.order }, actual);
  }
  if (completed.includes(event.kind === 'swap' ? event.exerciseId : event.slot.exerciseId)) return null;
  const skipped = current?.skipped ?? [];
  const swaps = { ...current?.swaps };
  if (event.kind === 'swap') {
    if (event.replacement) swaps[event.exerciseId] = event.replacement;
    else delete swaps[event.exerciseId];
    return gymAdjustments(day, { skipped, swaps, order: current?.order }, actual);
  }
  const key = gymSetKey(event.slot);
  const next = skipped.filter(slot => gymSetKey(slot) !== key);
  if (event.kind === 'skip') next.push(event.slot);
  return gymAdjustments(day, { skipped: next, swaps, order: current?.order }, actual);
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
