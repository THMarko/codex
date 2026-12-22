import { hasScheduledDance, weekdays, workoutStatus, type DancePlan, type TrainingEntry } from './journal';
import type { PersonalEvent } from './PersonalEvents';
import type { TrainingProfile } from './planningProfile';
import { goalSports, priorities, type Goal } from './trainingGoalsData';

type PlanInput = {
  today: string;
  profile: TrainingProfile | null;
  goals: readonly Goal[];
  entries: readonly TrainingEntry[];
  personalEvents: readonly PersonalEvent[];
  dancePlan: DancePlan;
};

type Slot = { day: string; index: number; minutes: number; nearbyDance: string[]; nearbyWorkouts: string[] };
type Limitation = 'pool-required' | 'stationary-bike-required' | 'no-dance-booked'
  | 'no-availability' | 'calendar-full' | 'allocated-to-other-goals';
type GoalGroup = { sport: string; goals: Goal[]; priority: Goal['priority']; weight: number; existing: number; proposed: number };
type ProposedWorkout = {
  day: string;
  sport: string;
  goalIds: string[];
  availableMinutes: number;
  reason: {
    priority: Goal['priority'];
    existingWorkouts: number;
    previouslyProposed: number;
    nearbyDance: string[];
    nearbyWorkouts: string[];
  };
};

function groupGoals(goals: readonly Goal[]): GoalGroup[] {
  const groups: GoalGroup[] = [];
  for (const sport of goalSports) {
    const matching = goals.filter(goal => goal.sport === sport).sort((a, b) =>
      priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!matching.length) continue;
    const priority = matching[0].priority;
    groups.push({ sport, goals: matching, priority, weight: priorities.length - priorities.indexOf(priority), existing: 0, proposed: 0 });
  }
  return groups;
}

function equipmentLimitation(sport: string, equipment: TrainingProfile['equipment']): Limitation | undefined {
  if (sport === 'Indoor swimming' && !equipment.includes('pool')) return 'pool-required';
  if (sport === 'Indoor cycling' && !equipment.includes('stationary-bike')) return 'stationary-bike-required';
}

export function generateWorkoutPlan({ today, profile, goals, entries, personalEvents, dancePlan }: PlanInput) {
  // The date labels are local calendar dates. UTC arithmetic keeps the sequence independent of DST.
  const base = new Date(today + 'T12:00:00Z');
  if (!Number.isFinite(base.getTime()) || base.toISOString().slice(0, 10) !== today || today < '0001-01-01' || today > '9999-12-16') {
    throw new RangeError('Expected a local calendar date with room for a two-week plan.');
  }
  const days = Array.from({ length: 16 }, (_, offset) => {
    const date = new Date(base);
    date.setUTCDate(base.getUTCDate() + offset);
    return { day: date.toISOString().slice(0, 10), weekday: (date.getUTCDay() + 6) % 7 };
  });
  const horizon = days.slice(1, 15);
  const missing: ('training-profile' | 'sport-goals')[] = [];
  if (!profile) missing.push('training-profile');
  const groups = groupGoals(goals);
  if (!groups.length) missing.push('sport-goals');

  const blockCounts = [0, 0];
  const workoutDays = new Set<string>();
  const occupied = new Set(personalEvents.map(event => event.day));
  const workoutsByDate = new Map<string, TrainingEntry[]>();
  for (const entry of entries) {
    occupied.add(entry.day);
    if (workoutStatus(entry) !== 'Skipped') workoutDays.add(entry.day);
    const onDate = workoutsByDate.get(entry.day) ?? [];
    onDate.push(entry);
    workoutsByDate.set(entry.day, onDate);
  }
  const danceDays = new Set(days.filter(date =>
    hasScheduledDance(date.day, today, weekdays[date.weekday], dancePlan)).map(date => date.day));
  const candidates: Slot[] = [];
  const availability = new Map(profile?.availability.map(slot => [slot.weekday, slot.minutes]));
  for (const [index, date] of horizon.entries()) {
    const dance = danceDays.has(date.day);
    const booked = workoutsByDate.get(date.day) ?? [];
    blockCounts[Math.floor(index / 7)] += booked.filter(entry => workoutStatus(entry) === 'Scheduled').length + Number(dance);
    for (const group of groups) {
      group.existing += booked.filter(entry => entry.sport === group.sport && workoutStatus(entry) !== 'Skipped').length
        + Number(dance && group.sport === 'Folk dance');
    }
    const minutes = availability.get(date.weekday + 1) ?? 0;
    if (!availability.has(date.weekday + 1) || dance || occupied.has(date.day)) continue;
    const adjacent = [days[index].day, days[index + 2].day];
    candidates.push({
      day: date.day, index, minutes,
      nearbyDance: adjacent.filter(key => danceDays.has(key)),
      nearbyWorkouts: adjacent.filter(key => workoutDays.has(key)),
    });
  }

  const eligible = groups.filter(group => group.sport !== 'Folk dance' && !equipmentLimitation(group.sport, profile?.equipment ?? []));
  const unfilled = [...candidates];
  const selected: Slot[] = [];
  if (!missing.length && eligible.length) {
    while (unfilled.length) {
      unfilled.sort((a, b) => Number(a.nearbyDance.length > 0) - Number(b.nearbyDance.length > 0)
        || blockCounts[Math.floor(a.index / 7)] - blockCounts[Math.floor(b.index / 7)] || b.minutes - a.minutes || a.index - b.index);
      const slot = unfilled.shift()!;
      selected.push(slot);
      blockCounts[Math.floor(slot.index / 7)]++;
      for (let i = unfilled.length - 1; i >= 0; i--) {
        if (Math.abs(unfilled[i].index - slot.index) === 1) unfilled.splice(i, 1);
      }
    }
  }

  const workouts: ProposedWorkout[] = selected.sort((a, b) => a.index - b.index).map(slot => {
    eligible.sort((a, b) => (a.existing + a.proposed) * b.weight - (b.existing + b.proposed) * a.weight
      || b.weight - a.weight || goalSports.indexOf(a.sport) - goalSports.indexOf(b.sport));
    const choice = eligible[0];
    const previouslyProposed = choice.proposed++;
    return {
      day: slot.day, sport: choice.sport, goalIds: choice.goals.map(goal => goal.id), availableMinutes: slot.minutes,
      reason: { priority: choice.priority, existingWorkouts: choice.existing, previouslyProposed,
        nearbyDance: slot.nearbyDance, nearbyWorkouts: slot.nearbyWorkouts },
    };
  });

  const goalSummary = groups.map(({ sport, goals, existing, proposed }) => {
    let limitation: Limitation | undefined;
    if (!missing.length && !existing && !proposed) {
      limitation = sport === 'Folk dance' ? 'no-dance-booked' : equipmentLimitation(sport, profile?.equipment ?? [])
        ?? (!availability.size ? 'no-availability' : candidates.length ? 'allocated-to-other-goals' : 'calendar-full');
    }
    return { sport, goalIds: goals.map(goal => goal.id), existing, proposed, limitation };
  });

  return { start: horizon[0].day, end: horizon[horizon.length - 1].day, missing, workouts, goalSummary, planningNotes: profile?.constraints ?? '' };
}
