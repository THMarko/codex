import { analyseWorkouts, type WorkoutAnalysisInput } from './analysis';
import { compareText, dayNumber, isoWeekday, localDate } from './dates';
import { analyseHistory, type CanonicalActivity, type HistoryInput, type ObservedNumber, type Sport } from './history';
import { buildCoachInsight } from './insights';
import { evaluateRecovery, type GuardInput, type GuardResult } from './recovery';
import { schedule, validateSchedule, type FixedSession, type ScheduleCaps, type ScheduleCandidate, type ScheduleInput, type ScheduleRole } from './scheduler';
import { computeForthScore, type ScoreInput } from './score';
import { summarizeSegments, type ActualSegmentMapping } from './segments';
import { buildFamiliarWorkout, type FamiliarWorkoutReference, type PaceRange, type Workout } from './workouts';

export { assessCompletion, classifyRevision, type RevisionInput } from './adaptation';
export { analyseWorkouts, type WorkoutAnalysisInput } from './analysis';
export { analyseHistory, type HistoryInput } from './history';
export { comparableScoreDelta, computeForthScore, type ScoreInput } from './score';
export { summarizeSegments, type ActualSegmentMapping } from './segments';

export const engineVersion = '2.0.0';
export const configVersion = '2.0.0-initial.1';

type Focus = 'ENDURANCE' | 'SPEED' | 'AEROBIC_CAPACITY' | 'THRESHOLD' | 'RUN_EFFICIENCY' | 'LONG_DISTANCE' | 'HILLS' | 'STRENGTH' | 'MOBILITY' | 'MAINTENANCE';
type Mode = 'AUTOMATIC' | 'GUIDED' | 'MANUAL';

export type PlanningGoal = {
  id: string;
  sport: Sport;
  kind: 'RACE' | 'DEVELOPMENT' | 'MAINTENANCE';
  priority: 1 | 2 | 3 | 4 | 5;
  status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  focusWeights?: Partial<Record<Focus, number>>;
  eventDate?: string;
  targetTimeS?: number;
};

export type RoutineSession = {
  id: string;
  countPerWeek: number;
  reference: FamiliarWorkoutReference;
  protected?: boolean;
};

export type ApprovedRoutine = {
  id: string;
  sessions: readonly RoutineSession[];
  caps: ScheduleCaps & { rolling: ScheduleCaps['rolling'] & { totalS: number } };
  approvedEasyPace?: PaceRange & { source: 'USER_APPROVED' };
  taperDays?: number;
  recoveryDays?: number;
};

type ExistingSession = FixedSession & {
  sport?: Sport;
  routineSessionId?: string;
  matchedActivityId?: string;
};

export type EngineInput = HistoryInput & {
  profile: {
    mode: Mode;
    availability: readonly { weekday: number; minutes: number }[];
    preferredWeekdays?: readonly number[];
    horizonDays?: number;
    routine: ApprovedRoutine | null;
    allowedTypes?: readonly string[];
    blockedTypes?: readonly string[];
  };
  goals: readonly PlanningGoal[];
  calendar?: {
    danceDates?: readonly string[];
    recurringDanceWeekdays?: readonly number[];
    danceOverrides?: readonly { date: string; scheduled: boolean }[];
    blockedDates?: readonly string[];
    reservations?: readonly { date: string; minutes: number }[];
    fixed?: readonly ExistingSession[];
  };
  wellness?: GuardInput['observations'];
  activeRestrictions?: GuardInput['activeRestrictions'];
  sleepTargetMinutes?: number;
  searchLimits?: Pick<ScheduleInput, 'beamWidth' | 'nodeBudget'>;
  activityAnalysis?: Omit<WorkoutAnalysisInput, 'userId' | 'activities'> & {
    segments?: readonly { sessionId: string; activityId: string; mappings: readonly ActualSegmentMapping[] }[];
  };
  scoreInputs?: Omit<ScoreInput, 'asOfDate'>;
};

type ProfileState = 'OBSERVING' | 'CALIBRATING' | 'READY' | 'REDUCED' | 'RETURN' | 'REVIEW' | 'DATA_GAP';
type Phase = 'CALIBRATION' | 'BASE' | 'BUILD' | 'MAINTENANCE' | 'DELOAD' | 'TAPER' | 'RECOVERY' | 'RETURN';

const stimulus: Record<Workout['role'], Partial<Record<Focus, number>>> = {
  EASY: { ENDURANCE: 1, AEROBIC_CAPACITY: 0.7, RUN_EFFICIENCY: 0.6, MAINTENANCE: 1 },
  RECOVERY: { ENDURANCE: 0.5, MAINTENANCE: 1 },
  LONG: { ENDURANCE: 1, AEROBIC_CAPACITY: 0.7, LONG_DISTANCE: 1 },
  TEMPO: { THRESHOLD: 1, AEROBIC_CAPACITY: 0.8, RUN_EFFICIENCY: 0.5 },
  INTERVAL: { SPEED: 1, AEROBIC_CAPACITY: 0.8, RUN_EFFICIENCY: 0.5 },
  SUPPORT: {},
};

function assertInteger(value: number, min: number, max: number, field: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(`Invalid ${field}`);
}

function referenceSport(reference: FamiliarWorkoutReference): Sport {
  return reference.role === 'SUPPORT' ? reference.sport : 'RUN_OUTDOOR';
}

function profileState(routine: ApprovedRoutine | null, history: ReturnType<typeof analyseHistory>, guard: GuardResult, today: number): ProfileState {
  if (guard.state === 'STOP_REVIEW') return 'REVIEW';
  if (!routine) return 'OBSERVING';
  if (guard.state === 'CAUTION') return 'REDUCED';
  const past14 = history.coverage.filter(day => dayNumber(day.localDate) >= today - 14 && dayNumber(day.localDate) < today);
  if (routine.sessions.some(session => referenceSport(session.reference) === 'RUN_OUTDOOR')
    && past14.length === 14 && past14.every(day => day.confirmed)
    && !history.activities.some(activity => activity.sport === 'RUN_OUTDOOR' && dayNumber(activity.localDate) >= today - 14)) return 'RETURN';
  if (history.coverage.some(day => day.status === 'PROVIDER_RESTRICTED' && dayNumber(day.localDate) >= today - 6)) return 'DATA_GAP';
  if (history.load7d.complete && routine.approvedEasyPace?.source === 'USER_APPROVED') return 'READY';
  return 'CALIBRATING';
}

function activityToFixed(activity: CanonicalActivity): FixedSession {
  const outdoor = activity.sport === 'RUN_OUTDOOR';
  const running = outdoor || activity.sport === 'RUN_INDOOR';
  const long = activity.classification === 'LONG';
  const demanding = running && (long || ['TEMPO', 'INTERVAL', 'HILL', 'RACE'].includes(activity.classification));
  const duration = activity.usableForMetrics && observedAtLeast(activity.sessionS, 0) ? activity.sessionS.value : null;
  const distance = activity.usableForMetrics && observedAtLeast(activity.distanceM, 0) ? activity.distanceM.value : null;
  return {
    id: `actual:${activity.id}`, date: activity.localDate, actual: true, run: running, long, demanding,
    dose: {
      totalS: duration,
      runS: running ? duration : 0,
      runM: running ? distance : 0,
      impactS: running || ['WALK', 'HIKE'].includes(activity.sport) ? duration : 0,
      moderateRunS: running && activity.classification !== 'EASY' ? null : 0,
      highRunS: running && activity.classification !== 'EASY' ? null : 0,
      strengthS: activity.sport === 'STRENGTH' ? duration : 0,
    },
  };
}

function workoutCandidate(workout: Workout, dates: string[]): ScheduleCandidate {
  const run = workout.sport === 'RUN_OUTDOOR';
  return {
    id: workout.id, run, demanding: workout.demanding, dates, long: workout.role === 'LONG',
    lowerStrength: workout.sport === 'STRENGTH' && ['LOWER', 'FULL'].includes(workout.strengthFocus ?? ''),
    dose: {
      totalS: workout.maxSessionS, runS: run ? workout.maxSessionS : 0, runM: workout.maxSessionM ?? 0,
      impactS: run || workout.sport === 'HIKE' || workout.sport === 'WALK' ? workout.maxSessionS : 0,
      moderateRunS: run ? workout.maxModerateWorkS : 0, highRunS: run ? workout.maxHighWorkS : 0,
      strengthS: workout.sport === 'STRENGTH' ? workout.maxSessionS : 0,
    },
  };
}

function observedAtLeast(reading: ObservedNumber, minimum: number): boolean {
  return (reading.quality === 'HIGH' || reading.quality === 'MEDIUM') && reading.value !== null && reading.value >= minimum;
}

function benefit(reference: FamiliarWorkoutReference, goal: PlanningGoal): number {
  if (referenceSport(reference) !== goal.sport) return 0;
  const weights = Object.entries(goal.focusWeights ?? {}).sort(([a], [b]) => compareText(a, b)) as [Focus, number][];
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  if (!total || reference.role === 'SUPPORT') return goal.priority;
  return goal.priority * weights.reduce((sum, [focus, weight]) => sum + weight / total * (stimulus[reference.role][focus] ?? 0), 0);
}

function validateRoutine(routine: ApprovedRoutine) {
  if (!routine.id || !Number.isFinite(routine.caps.rolling.totalS) || routine.caps.rolling.totalS <= 0) throw new RangeError('Expected an approved routine and weekly time cap');
  if (routine.approvedEasyPace && (routine.approvedEasyPace.kind !== 'PACE_RANGE' || routine.approvedEasyPace.source !== 'USER_APPROVED'
    || routine.approvedEasyPace.fallbackEffort !== 'LOW' || !routine.approvedEasyPace.anchorId
    || !Number.isFinite(routine.approvedEasyPace.minSpeedMps) || routine.approvedEasyPace.minSpeedMps <= 0
    || !Number.isFinite(routine.approvedEasyPace.maxSpeedMps) || routine.approvedEasyPace.maxSpeedMps < routine.approvedEasyPace.minSpeedMps)) {
    throw new RangeError('Invalid approved easy pace range');
  }
  assertInteger(routine.taperDays ?? 0, 0, 28, 'taper duration');
  assertInteger(routine.recoveryDays ?? 0, 0, 28, 'post-race recovery duration');
  const ids = new Set<string>();
  let weeklyCount = 0;
  for (const session of routine.sessions) {
    if (!session.id || ids.has(session.id)) throw new RangeError('Duplicate or empty routine session id');
    ids.add(session.id);
    assertInteger(session.countPerWeek, 1, 7, 'routine frequency');
    weeklyCount += session.countPerWeek;
    if (!buildFamiliarWorkout({ id: session.id, reference: session.reference, availableSeconds: 86_400, allowDemanding: true })) {
      throw new RangeError('Invalid familiar workout reference');
    }
  }
  assertInteger(weeklyCount, 0, 14, 'number of approved weekly sessions');
}

function phaseForDay(day: number, today: number, state: ProfileState, eventDays: readonly number[], routine: ApprovedRoutine | null): Phase {
  if (state === 'RETURN') return 'RETURN';
  if (state === 'REDUCED' || state === 'REVIEW') return 'DELOAD';
  if (eventDays.some(event => day > event && day <= event + (routine?.recoveryDays ?? 0))) return 'RECOVERY';
  if (eventDays.some(event => day < event && day >= event - (routine?.taperDays ?? 0))) return 'TAPER';
  if (state !== 'READY') return 'CALIBRATION';
  if (eventDays.some(event => day >= today + 14 && day < event)) return 'BUILD';
  return eventDays.length ? 'BASE' : 'MAINTENANCE';
}

export function evaluateEngine(input: EngineInput) {
  const today = dayNumber(input.localToday);
  const horizonDays = input.profile.horizonDays ?? 28;
  assertInteger(horizonDays, 14, 28, 'detailed horizon');
  if (!['AUTOMATIC', 'GUIDED', 'MANUAL'].includes(input.profile.mode)) throw new RangeError('Invalid planning mode');
  const startDate = localDate(today + 1);
  const endDate = localDate(today + horizonDays);
  const routine = input.profile.routine;
  if (routine) validateRoutine(routine);
  const goals = input.goals.filter(goal => !goal.status || goal.status === 'ACTIVE').sort((a, b) =>
    b.priority - a.priority || compareText(a.id, b.id));
  const goalIds = new Set<string>();
  for (const goal of goals) {
    if (!goal.id || goalIds.has(goal.id)) throw new RangeError('Duplicate or empty goal id');
    goalIds.add(goal.id);
    assertInteger(goal.priority, 1, 5, 'goal priority');
    for (const weight of Object.values(goal.focusWeights ?? {})) {
      if (!Number.isFinite(weight) || weight < 0 || weight > 1_000_000) throw new RangeError('Invalid focus weight');
    }
    if (goal.eventDate) dayNumber(goal.eventDate);
  }
  const datedRaces = goals.flatMap(goal => goal.kind === 'RACE' && goal.eventDate
    ? [{ goalId: goal.id, date: goal.eventDate, priority: goal.priority }] : [])
    .sort((a, b) => compareText(a.date, b.date) || b.priority - a.priority || compareText(a.goalId, b.goalId));
  const races = datedRaces.filter(race => dayNumber(race.date) >= today);
  const eventDays = [...new Set(datedRaces.map(race => dayNumber(race.date)))].filter(day => day >= today - (routine?.recoveryDays ?? 0));
  const history = analyseHistory(input);
  const workoutAnalysis = input.activityAnalysis ? analyseWorkouts({ userId: input.userId, activities: history.activities,
    plan: input.activityAnalysis.plan, links: input.activityAnalysis.links, excludedPairs: input.activityAnalysis.excludedPairs }) : null;
  const matchesByActivity = new Map(workoutAnalysis?.sessions.flatMap(session => session.activityId ? [[session.activityId, session.sessionId] as const] : []) ?? []);
  const matchesBySession = new Map([...matchesByActivity].map(([activityId, sessionId]) => [sessionId, activityId]));
  const guard = evaluateRecovery({ localToday: input.localToday, cutoff: input.cutoff,
    observations: input.wellness, activeRestrictions: input.activeRestrictions, sleepTargetMinutes: input.sleepTargetMinutes,
    coverageComplete: history.coverage.filter(day => day.confirmed && dayNumber(day.localDate) >= today - 7 && dayNumber(day.localDate) < today).length === 7 });
  const state = profileState(routine, history, guard, today);
  const phase = (day: number) => phaseForDay(day, today, state, eventDays, routine);
  const operational = Array.from({ length: horizonDays }, (_, offset) => ({ day: today + offset + 1, date: localDate(today + offset + 1) }));

  const availability = new Map<number, number>();
  for (const { weekday, minutes } of input.profile.availability) {
    assertInteger(weekday, 1, 7, 'weekday');
    assertInteger(minutes, 0, 1440, 'time budget');
    if (availability.has(weekday)) throw new RangeError('Duplicate weekday availability');
    availability.set(weekday, minutes * 60);
  }
  const preferred = new Set(input.profile.preferredWeekdays ?? []);
  for (const day of preferred) assertInteger(day, 1, 7, 'preferred weekday');
  const calendar = input.calendar;
  const recurringDance = new Set(calendar?.recurringDanceWeekdays ?? []);
  for (const day of recurringDance) assertInteger(day, 1, 7, 'recurring dance weekday');
  const danceDates = new Set((calendar?.danceDates ?? []).map(dayNumber));
  for (let day = today + 1; day <= today + horizonDays + 1; day++) {
    if (recurringDance.has(isoWeekday(day))) danceDates.add(day);
  }
  const overrides = new Set<number>();
  for (const item of calendar?.danceOverrides ?? []) {
    const day = dayNumber(item.date);
    if (overrides.has(day)) throw new RangeError('Duplicate dance override');
    overrides.add(day);
    if (item.scheduled) danceDates.add(day);
    else danceDates.delete(day);
  }
  const reservations = new Map<number, number>();
  for (const { date, minutes } of calendar?.reservations ?? []) {
    assertInteger(minutes, 0, 1440, 'reservation duration');
    const day = dayNumber(date);
    reservations.set(day, Math.min(86_400, (reservations.get(day) ?? 0) + minutes * 60));
  }
  const actuals = history.activities.filter(activity => dayNumber(activity.localDate) >= today - 5 && activity.sport !== 'FOLK_DANCE');
  const actualDates = new Map(actuals.filter(activity => activity.usableForMetrics).map(activity => [activity.id, activity.localDate]));
  const existing = (calendar?.fixed ?? []).filter(session => {
    const match = matchesBySession.get(session.id) ?? session.matchedActivityId;
    return !match || actualDates.get(match) !== session.date;
  });
  const caps = routine ? { ...routine.caps, maxRunsIn7Days: Math.min(routine.caps.maxRunsIn7Days ?? 7,
    routine.sessions.filter(session => referenceSport(session.reference) === 'RUN_OUTDOOR').reduce((sum, session) => sum + session.countPerWeek, 0)) }
    : { rolling: {} };
  const scheduleInput: ScheduleInput = {
    startDate, endDate, caps, roles: [],
    availability: operational.map(({ date, day }) => ({ date, availableS: availability.get(isoWeekday(day)) ?? 0, reservedS: reservations.get(day) ?? 0 })),
    danceDates: [...danceDates].sort((a, b) => a - b).map(localDate),
    blockedDates: [...(calendar?.blockedDates ?? []), ...races.map(race => race.date)],
    fixed: [...existing, ...actuals.map(activityToFixed)],
  };

  const workoutsById = new Map<string, { workout: Workout; goalIds: string[] }>();
  const roles: ScheduleRole[] = [];
  const allowDemanding = state === 'READY' && guard.state === 'NO_EXTRA_CAUTION';
  const recentOutdoorRuns = history.activities.filter(activity => activity.usableForMetrics && activity.sport === 'RUN_OUTDOOR'
    && dayNumber(activity.localDate) >= today - 30 && dayNumber(activity.localDate) < today);
  if (routine && input.profile.mode !== 'MANUAL' && guard.state !== 'STOP_REVIEW') {
    for (let offset = 0; offset < horizonDays; offset += 7) {
      const week = operational.slice(offset, offset + 7);
      for (const reference of [...routine.sessions].sort((a, b) => compareText(a.id, b.id))) {
        const sport = referenceSport(reference.reference);
        const relevant = goals.filter(goal => goal.sport === sport);
        if (!relevant.length) continue;
        const soleReferenceForSport = routine.sessions.filter(session => referenceSport(session.reference) === sport).length === 1;
        const fixedCount = existing.filter(session => week.some(day => day.date === session.date) &&
          (session.routineSessionId === reference.id || (!session.routineSessionId && soleReferenceForSport && session.sport === sport))).length;
        const count = Math.max(0, Math.floor(reference.countPerWeek * week.length / 7) - fixedCount);
        const variants = new Map<string, { workout: Workout; dates: string[] }>();
        for (const { date, day } of week) {
          const dayPhase = phase(day);
          const constrainedPhase = ['TAPER', 'RECOVERY', 'RETURN', 'DELOAD'].includes(dayPhase);
          if (constrainedPhase && !['RECOVERY', 'SUPPORT'].includes(reference.reference.role)) continue;
          const fixedSeconds = existing.filter(session => session.date === date).reduce((total, session) => total + (session.dose.totalS ?? 0), 0);
          const availableSeconds = (availability.get(isoWeekday(day)) ?? 0) - (reservations.get(day) ?? 0) - fixedSeconds;
          const workout = buildFamiliarWorkout({ id: reference.id, reference: reference.reference, availableSeconds,
            allowDemanding: allowDemanding && !constrainedPhase,
            easyPace: !constrainedPhase && guard.state === 'NO_EXTRA_CAUTION' ? routine.approvedEasyPace : undefined });
          if (!workout) continue;
          if (workout.role === 'LONG' && new Set(recentOutdoorRuns.filter(activity => activity.classification === 'LONG'
            && observedAtLeast(activity.distanceM, workout.maxSessionM)
            && observedAtLeast(activity.sessionS, workout.maxSessionS)).map(activity => activity.localDate)).size < 3) continue;
          if ((workout.role === 'TEMPO' || workout.role === 'INTERVAL') && new Set(recentOutdoorRuns.filter(activity =>
            activity.classification === workout.role && dayNumber(activity.localDate) >= today - 21
            && observedAtLeast(activity.sessionS, workout.maxSessionS)).map(activity => activity.localDate)).size < 2) continue;
          const identifiers = [workout.role, workout.templateId, workout.sport];
          if (identifiers.some(type => input.profile.blockedTypes?.includes(type))) continue;
          const allowedTypes = input.profile.allowedTypes;
          if (allowedTypes && !identifiers.some(type => allowedTypes.includes(type))) continue;
          const variantKey = `${workout.maxSessionS}/${workout.anchorSnapshotIds.length ? 'pace' : 'effort'}`;
          const variant = variants.get(variantKey) ?? { workout, dates: [] };
          variant.dates.push(date);
          variants.set(variantKey, variant);
        }
        for (let index = 0; index < count; index++) {
          const id = `${week[0].date}/${encodeURIComponent(reference.id)}/${index}`;
          const candidates = [...variants].map(([key, { workout, dates }]) => {
            const candidateId = `${id}/${key}`;
            const identified = { ...workout, id: candidateId };
            workoutsById.set(candidateId, { workout: identified, goalIds: relevant.map(goal => goal.id) });
            return workoutCandidate(identified, dates);
          });
          roles.push({ id, candidates, dates: week.map(day => day.date), protected: reference.protected,
            preferredDates: week.filter(day => preferred.has(isoWeekday(day.day))).map(day => day.date),
            utility: relevant.reduce((total, goal) => total + benefit(reference.reference, goal), 0) });
        }
      }
    }
  }
  const solverInput = { ...scheduleInput, ...input.searchLimits, roles };
  const proposal = schedule(solverInput);
  const validation = validateSchedule(solverInput, proposal.sessions);
  if (validation.some(issue => issue.roleId !== undefined)) throw new Error('FORTH scheduler returned an invalid plan');
  const sessions = proposal.sessions.map(session => ({ ...session, ...workoutsById.get(session.candidateId)! }));

  const lastForecast = eventDays.reduce((end, day) => Math.max(end, day + (routine?.recoveryDays ?? 0)), today + horizonDays);
  const forecast: { startDate: string; endDate: string; phase: Phase }[] = [];
  const boundaries = new Set([today + 1, today + 15, lastForecast + 1]);
  for (const event of eventDays) {
    boundaries.add(event - (routine?.taperDays ?? 0));
    boundaries.add(event + 1);
    boundaries.add(event + (routine?.recoveryDays ?? 0) + 1);
  }
  const inForecast = [...boundaries].filter(day => day >= today + 1 && day <= lastForecast + 1).sort((a, b) => a - b);
  for (let index = 0; index + 1 < inForecast.length; index++) {
    const from = inForecast[index];
    const to = inForecast[index + 1] - 1;
    const previous = forecast.at(-1);
    if (previous?.phase === phase(from)) previous.endDate = localDate(to);
    else forecast.push({ startDate: localDate(from), endDate: localDate(to), phase: phase(from) });
  }
  const decision = guard.state === 'STOP_REVIEW' ? 'BLOCK' : sessions.length || proposal.fixedConflicts.length ? 'REVIEW' : 'NO_CHANGE';
  const planningReasons = [
    ...(!routine ? ['APPROVED_ROUTINE_REQUIRED'] : []),
    ...(!goals.length ? ['ACTIVE_GOAL_REQUIRED'] : []),
    ...(input.profile.mode === 'MANUAL' ? ['MANUAL_MODE'] : []),
    ...(!scheduleInput.availability.some(day => day.availableS > (day.reservedS ?? 0)) ? ['NO_AVAILABLE_TIME'] : []),
    ...(proposal.fixedConflicts.length ? ['FIXED_CALENDAR_CONFLICT'] : []),
    ...(!allowDemanding ? guard.reasons : []),
  ];
  const analysisPlans = new Map(input.activityAnalysis?.plan.sessions.map(session => [session.id, session.workout]) ?? []);
  const segmentResults = (input.activityAnalysis?.segments ?? []).flatMap(({ activityId, sessionId, mappings }) => {
    const workout = analysisPlans.get(sessionId);
    if (!workout || matchesByActivity.get(activityId) !== sessionId) return [];
    return [{ sessionId, activityId, segments: summarizeSegments(workout.steps, mappings) }];
  }).sort((a, b) => compareText(a.sessionId, b.sessionId));
  const segmentsByActivity = new Map(segmentResults.map(result => [result.activityId, result.segments]));
  if (segmentsByActivity.size !== segmentResults.length) throw new RangeError('Provide a single explicit segment mapping per matched activity');
  const insights = history.activities.filter(activity => dayNumber(activity.localDate) >= today - 27).flatMap(activity => {
    const insight = buildCoachInsight(activity, matchesByActivity.get(activity.id) ?? null,
      segmentsByActivity.get(activity.id)?.inBandFraction ?? null);
    return insight ? [insight] : [];
  });
  const score = input.scoreInputs ? computeForthScore({ ...input.scoreInputs, asOfDate: input.localToday }) : null;
  return { engineVersion, configVersion, cutoff: input.cutoff, profileState: state, recoveryGuard: guard, history,
    macroForecast: { forecast: true as const, blocks: forecast, races },
    detailedPlan: { startDate, endDate, focusEndDate: localDate(today + 7), ...proposal, sessions, planningReasons },
    decision: { classification: decision, requiresApproval: decision === 'REVIEW' },
    workoutAnalysis, segmentResults, insights, score };
}
