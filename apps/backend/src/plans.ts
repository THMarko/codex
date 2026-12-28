import { configVersion, evaluateEngine, type EngineInput, type PlanningGoal, type RoutineSession } from '../../../packages/engine-core/src/index';
import type { ActivitySummaryInput, DayCoverageInput, Sport } from '../../../packages/engine-core/src/history';
import { ApiError, calendarDay, record, uuid } from './http';
import type { Supabase } from './supabase';
import { readWorkoutSessions } from './workoutSessions';
import { gymPlanningWorkload } from '../../../packages/engine-core/src/strengthWorkload';
import exerciseCatalog from '../../../src/training/exercises/exercise-catalog.json';

const exerciseMuscles = new Map(exerciseCatalog.exercises.map(item => [item.id, item.primaryMuscles]));

export const planSports = ['RUN_OUTDOOR', 'WALK', 'HIKE', 'BIKE_INDOOR', 'POOL_SWIM', 'MOBILITY', 'STRENGTH'] as const;
type PlanSport = typeof planSports[number];

export type PlanRequest = {
  availability: { weekday: number; minutes?: number }[];
  goals: { id: string; sport: PlanSport; priority: number; eventDate?: string; focus?: 'ENDURANCE' | 'SPEED' | 'MAINTENANCE' }[];
  routine: { sport: PlanSport; count: number; minutes: number; warmup?: number; cooldown?: number; maxMeters?: number }[];
  blockedDates: string[];
  recurringDanceWeekdays: number[];
  danceOverrides: { date: string; scheduled: boolean }[];
  weeklyMinutes: number;
  confirmed: boolean;
  restriction: boolean;
};

function invalid(): never {
  throw new ApiError(400, 'INVALID_PLAN_INPUT', 'Review the availability, goals and confirmed routine.');
}

function array(value: unknown, max: number): unknown[] {
  return Array.isArray(value) && value.length <= max ? value : invalid();
}

function integer(value: unknown, min: number, max: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : invalid();
}

function planSport(value: unknown): PlanSport {
  return planSports.find(sport => sport === value) ?? invalid();
}

function unique<T, K>(items: T[], key: (item: T) => K): T[] {
  return new Set(items.map(key)).size === items.length ? items : invalid();
}

function shiftDay(date: string, offset: number): string {
  return new Date(Date.parse(date) + offset * 86_400_000).toISOString().slice(0, 10);
}

function getPlanInputs(raw: unknown) {
  const data = record(raw);
  if (data.confirmed !== true || typeof data.restriction !== 'boolean') invalid();
  const weeklyMinutes = integer(data.weeklyMinutes, 1, 3600);
  const availability = unique(array(data.availability, 7).map(item => {
    const row = record(item);
    // Day selection opens a slot. The Engine sizes candidates using the confirmed routine,
    // recent activity and recovery, within the existing rolling training budget.
    return { weekday: integer(row.weekday, 1, 7),
      minutes: row.minutes === undefined ? Math.min(weeklyMinutes, 1440) : integer(row.minutes, 1, 1440) };
  }), item => item.weekday);
  const goals: PlanningGoal[] = unique(array(data.goals, 40).map(item => {
    const row = record(item);
    if (typeof row.id !== 'string' || !row.id.length || row.id.length > 120) invalid();
    const eventDate = row.eventDate;
    if (eventDate !== undefined && !calendarDay(eventDate)) invalid();
    const focus = row.focus;
    if (focus !== undefined && focus !== 'ENDURANCE' && focus !== 'SPEED' && focus !== 'MAINTENANCE') invalid();
    return { id: row.id, sport: planSport(row.sport), priority: integer(row.priority, 1, 5) as PlanningGoal['priority'],
      kind: eventDate ? 'RACE' : focus === 'MAINTENANCE' ? 'MAINTENANCE' : 'DEVELOPMENT',
      ...(eventDate ? { eventDate } : {}), ...(focus ? { focusWeights: { [focus]: 1 } } : {}) };
  }), item => item.id);
  const sessions: RoutineSession[] = unique(array(data.routine, 7).map(item => {
    const row = record(item);
    const sport = planSport(row.sport);
    const minutes = integer(row.minutes, 1, 720);
    const countPerWeek = integer(row.count, 1, 7);
    if (sport === 'RUN_OUTDOOR') {
      const warmup = integer(row.warmup, 1, minutes - 2);
      const cooldown = integer(row.cooldown, 1, minutes - warmup - 1);
      return { id: sport, countPerWeek, reference: { role: 'EASY' as const, warmupSeconds: warmup * 60,
        cooldownSeconds: cooldown * 60, workSeconds: (minutes - cooldown - warmup) * 60, maxSessionM: integer(row.maxMeters, 1, 100_000) } };
    }
    const support = { role: 'SUPPORT' as const, durationSeconds: minutes * 60 };
    return { id: sport, countPerWeek, reference: sport === 'STRENGTH' ? { ...support, sport, strengthFocus: 'CORE' as const } : { ...support, sport } };
  }), item => item.id);
  if (sessions.reduce((sum, session) => sum + session.countPerWeek, 0) > 14) invalid();

  const validateDate = (value: unknown) => {
    if (!calendarDay(value)) invalid();
    return value;
  };
  const calendar = {
    blockedDates: [...new Set(array(data.blockedDates, 40).map(validateDate))],
    recurringDanceWeekdays: unique(array(data.recurringDanceWeekdays, 7).map(day => integer(day, 1, 7)), value => value),
    danceOverrides: unique(array(data.danceOverrides, 16).map(item => {
      const row = record(item);
      if (typeof row.scheduled !== 'boolean') invalid();
      return { date: validateDate(row.date), scheduled: row.scheduled };
    }), item => item.date),
  };
  const profile: EngineInput['profile'] = {
    mode: 'GUIDED', horizonDays: 14, availability,
    routine: sessions.length ? { id: 'confirmed-routine', sessions,
      caps: { rolling: { totalS: weeklyMinutes * 60 }, maxDemandingIn7Days: 0 } } : null,
  };
  return { profile, goals, calendar, activeRestrictions: data.restriction ? ['OWNER_REPORTED_RESTRICTION'] : [] };
}

type ActivityRow = {
  id: string; sport: Sport; local_date: string; started_at: string | null; known_at: string;
  distance_m: number | null; moving_s: number | null; elapsed_s: number | null;
  avg_hr_bpm: number | null; ascent_m: number | null; version: number;
  gym_activity_pairs?: { active: boolean; session_id: string }[];
  workout_feedback?: { known_at: string; effort_cr10: number | null }[];
  activity_sources?: { provider: string; source_id: string; upstream_source: string | null; provider_deleted_at?: string | null }[];
};

type CoverageRow = { restricted_days: string[]; oldest: string; newest_exclusive: string; known_at: string };

async function syncVersion(db: Supabase): Promise<string | null> {
  const params = new URLSearchParams({ select: 'last_sync_at', user_id: `eq.${db.owner}`, provider: 'eq.intervals_icu' });
  const rows = await db.data<{ last_sync_at: string | null }[]>(`integration_accounts?${params}`);
  return rows[0]?.last_sync_at ?? null;
}

async function coverage(db: Supabase, today: string): Promise<DayCoverageInput[]> {
  const params = new URLSearchParams({ select: 'restricted_days,oldest,newest_exclusive,known_at', user_id: `eq.${db.owner}`,
    provider: 'eq.intervals_icu', newest_exclusive: `gt.${shiftDay(today, -7)}`, oldest: `lte.${today}`,
    order: 'known_at.desc,oldest.asc,newest_exclusive.asc', limit: '100' });
  const ranges = await db.data<CoverageRow[]>(`coverage_manifest?${params}`);
  return Array.from({ length: 8 }, (_, index) => shiftDay(today, index - 7)).flatMap(localDate => {
    const latest = ranges.find(row => row.oldest <= localDate && row.newest_exclusive > localDate);
    return latest?.restricted_days.includes(localDate) ? [{ userId: db.owner, localDate,
      knownAt: new Date(latest.known_at).toISOString(), status: 'PROVIDER_RESTRICTED' }] : [];
  });
}

async function history(db: Supabase, localToday: string): Promise<Array<ActivitySummaryInput & { pairedGymSessionId?: string }>> {
  const params = new URLSearchParams({
    select: 'id,sport,local_date,started_at,known_at,distance_m,moving_s,elapsed_s,avg_hr_bpm,ascent_m,version,activity_sources(provider,source_id,upstream_source,provider_deleted_at),workout_feedback(known_at,effort_cr10),gym_activity_pairs(active,session_id)',
    user_id: `eq.${db.owner}`, dedupe_status: 'eq.distinct', local_date: `gte.${shiftDay(localToday, -30)}`,
    order: 'local_date.asc,id.asc', limit: '1000',
    'workout_feedback.order': 'version.desc', 'workout_feedback.limit': '1',
  });
  params.append('local_date', `lte.${localToday}`);
  const rows = await db.data<ActivityRow[]>(`activities?${params}`);
  if (rows.length >= 1000) throw new ApiError(409, 'HISTORY_LIMIT', 'The planning history exceeds the current review limit.');
  return rows.filter(row => !row.activity_sources?.length || row.activity_sources.some(source => !source.provider_deleted_at)).map(row => {
    const link = row.activity_sources?.length === 1 ? row.activity_sources[0] : undefined;
    const feedback = row.workout_feedback?.[0];
    const pair = row.gym_activity_pairs?.find(item => item.active);
    return {
      ...(feedback?.effort_cr10 != null && row.elapsed_s != null ? { sessionS: row.elapsed_s,
        context: { sessionDefinition: 'recorded-elapsed' }, feedback: { knownAt: new Date(feedback.known_at).toISOString(),
          sessionRpeCr10: feedback.effort_cr10, sessionDefinition: 'recorded-elapsed' } } : {}),
      ...(pair ? { pairedGymSessionId: pair.session_id } : {}),
      id: row.id, sourceId: link?.source_id ?? row.id, source: link ? [link.provider, link.upstream_source].filter(Boolean).join(':') : 'canonical',
      userId: db.owner, sport: row.sport, localDate: row.local_date,
      startedAt: row.started_at ? new Date(row.started_at).toISOString() : null, knownAt: new Date(row.known_at).toISOString(),
      dataVersion: row.version, distanceM: row.distance_m, movingS: row.moving_s, elapsedS: row.elapsed_s,
      avgHrBpm: row.avg_hr_bpm, ascentM: row.ascent_m,
    };
  });
}

async function digest(value: unknown): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function preparePlan(db: Supabase, timeZone: string, raw: unknown, strengthEnabled: boolean) {
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => date.find(item => item.type === type)?.value;
  const localToday = `${part('year')}-${part('month')}-${part('day')}`;
  const inputs = getPlanInputs(raw);
  const watermark = await syncVersion(db);
  const [activityHistory, sourceCoverage, gym] = await Promise.all([history(db, localToday), coverage(db, localToday),
    strengthEnabled ? readWorkoutSessions(db) : Promise.resolve([])]);
  if (watermark !== await syncVersion(db)) throw new ApiError(409, 'HISTORY_CHANGED', 'History changed while preparing this plan. Try again.');
  const searchLimits = { beamWidth: 2, nodeBudget: 640 };
  const cutoff = new Date().toISOString();
  const fixed = gymPlanningWorkload(gym, { today: localToday, cutoff, timeZone, exerciseMuscles, importedStrength: [] });
  const gymIds = new Set(fixed.filter(workout => workout.dose.totalS != null).map(workout => workout.id));
  const activitySummaries = activityHistory.filter(item => !item.pairedGymSessionId || !gymIds.has('gym/' + item.pairedGymSessionId));
  const result = evaluateEngine({ ...inputs, calendar: { ...inputs.calendar, fixed },
    userId: db.owner, localToday, cutoff, activitySummaries, sourceCoverage, searchLimits });
  const { sessions, startDate, endDate, planningReasons, fixedConflicts, status } = result.detailedPlan;
  const canApprove = result.decision.requiresApproval && sessions.length > 0 && fixedConflicts.length === 0;
  const output = { startDate, endDate, sessions, planningReasons, status, canApprove, engineVersion: result.engineVersion,
    profileState: result.profileState, recoveryGuard: result.recoveryGuard };
  return { watermark, plan: { ...output,
    fingerprint: await digest({ owner: db.owner, configVersion, searchLimits, inputs, watermark, activitySummaries, sourceCoverage,
      ...(fixed.length ? { fixed } : {}), output }) } };
}

export async function buildPlan(db: Supabase, timeZone: string, raw: unknown, strengthEnabled = false) {
  return (await preparePlan(db, timeZone, raw, strengthEnabled)).plan;
}

type RevisionRow = { id: string; input_fingerprint: string; starts_on: string; ends_before: string };
type SessionRow = { logical_session_id: string; local_date: string; sport: PlanSport; title: string; workout: unknown; status: 'scheduled' | 'skipped' };

async function getRevision(db: Supabase, revisionId?: string) {
  const params = new URLSearchParams({ select: 'id,input_fingerprint,starts_on,ends_before', user_id: `eq.${db.owner}`, status: 'eq.published', limit: '1' });
  if (revisionId) params.set('id', `eq.${revisionId}`);
  else params.set('is_active', 'eq.true');
  return (await db.data<RevisionRow[]>(`plan_revisions?${params}`))[0];
}

export async function readPublishedPlan(db: Supabase) {
  const revision = await getRevision(db);
  if (!revision) return { revisionId: null, sessions: [] };
  const params = new URLSearchParams({ select: 'logical_session_id,local_date,sport,title,workout,status', user_id: `eq.${db.owner}`,
    revision_id: `eq.${revision.id}`, status: 'in.(scheduled,skipped)', order: 'local_date.asc,logical_session_id.asc' });
  const rows = await db.data<SessionRow[]>(`plan_session_versions?${params}`);
  const matchQuery = new URLSearchParams({ user_id: 'eq.' + db.owner, is_current: 'eq.true',
    logical_session_id: 'in.(' + rows.map(row => row.logical_session_id).join(',') + ')',
    select: 'logical_session_id,activity_id' });
  const matches = rows.length ? await db.data<{ logical_session_id: string; activity_id: string }[]>('activity_matches?' + matchQuery) : [];
  const bySession = new Map(matches.map(match => [match.logical_session_id, match.activity_id]));
  return { revisionId: revision.id, startsOn: revision.starts_on, endsBefore: revision.ends_before, sessions: rows.map(row => ({ id: row.logical_session_id, day: row.local_date,
    sport: row.sport, title: row.title, workout: row.workout, status: row.status, linkedActivityId: bySession.get(row.logical_session_id) ?? null })) };
}

export async function publishPlan(db: Supabase, timeZone: string, { revisionId, fingerprint, inputs }: Record<string, unknown>, strengthEnabled = false) {
  if (typeof revisionId !== 'string' || !uuid.test(revisionId) || typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    throw new ApiError(400, 'INVALID_REVISION', 'Review a plan before approving it.');
  }
  const existing = await getRevision(db, revisionId);
  if (existing?.input_fingerprint === fingerprint) return { status: 'replayed', revisionId };
  const { plan, watermark } = await preparePlan(db, timeZone, inputs, strengthEnabled);
  if (plan.fingerprint !== fingerprint || !plan.canApprove) {
    throw new ApiError(409, 'STALE_PLAN', 'Your planning data changed. Generate a new preview.');
  }
  const result = await db.rpc<{ status: 'published' | 'replayed' | 'conflict' | 'stale'; revisionId: string | null }>('publish_initial_plan', {
    p_revision_id: revisionId, p_engine_version: plan.engineVersion, p_start_date: plan.startDate,
    p_end_date: shiftDay(plan.endDate, 1), p_input_fingerprint: fingerprint, p_expected_last_sync_at: watermark,
    p_sessions: plan.sessions.map(session => ({ logicalSessionId: crypto.randomUUID(), localDate: session.date,
      sport: session.workout.sport, title: session.workout.role === 'EASY' ? 'Easy run' : session.workout.sport, workout: session.workout })),
  });
  if (result.status === 'stale') throw new ApiError(409, 'STALE_PLAN', 'Imported history changed. Generate a new preview.');
  if (result.status === 'conflict') throw new ApiError(409, 'ACTIVE_PLAN_EXISTS', 'An active plan already exists. Review it before making changes.');
  return result;
}
