import { computeForthScore } from '../../../packages/engine-core/src/score';
import { strengthFocusGroups, strengthRecoveryConflict } from '../../../packages/engine-core/src/strengthSession';
import type { GymWorkout, WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { ApiError, uuid } from './http';
import { readPublishedPlan } from './plans';
import { changePlanSession } from './intervalsPlan';
import type { Supabase } from './supabase';

type Scheduled = Awaited<ReturnType<typeof readPublishedPlan>>['sessions'][number];
type Recommendation = { sessionId: string; day: string; title: string; revisionId: string;
  reason: string; target: string | null };
type Change = { sessionId: string; before: { day: string; title: string; status: string } | null;
  after: { day: string; title: string; status: string }; reason: string };
type Decision = { id: string; known_at: string; revision_id: string; status: string; diff: Change };

const shift = (day: string, offset: number) => new Date(Date.parse(day) + offset * 86_400_000).toISOString().slice(0, 10);
const weekday = (day: string) => (new Date(day + 'T12:00:00Z').getUTCDay() || 7);
const demanding = (session: Scheduled) => ['TEMPO', 'INTERVAL', 'LONG'].includes(String((session.workout as { role?: string })?.role));
const focusGroups = (session: Scheduled) => strengthFocusGroups((session.workout as { strengthFocus?: 'UPPER' | 'LOWER' | 'FULL' | 'CORE' })?.strengthFocus);
type NativeWorkout = { local_date: string; gym_workout: GymWorkout; gym_sets: WorkoutDraft['gymSets']; strength_result: WorkoutDraft['strengthResult'] };

export async function readEngineReview(db: Supabase, today: string) {
  const filter = { user_id: 'eq.' + db.owner };
  const ownerQuery = (values: Record<string, string>) => new URLSearchParams({ ...filter, ...values });
  const sevenDays = shift(today, -6);
  const [plan, decisions, activity, wellness, events, dance, profile, accounts, restrictions, workoutRows, preferences] = await Promise.all([
    readPublishedPlan(db),
    db.data<Decision[]>('decisions?' + ownerQuery({ select: 'id,known_at,revision_id,status,diff', order: 'known_at.desc,id.desc', limit: '40' })),
    db.data<{ local_date: string; moving_s: number | null; activity_sources: { provider_deleted_at: string | null }[] }[]>
      ('activities?' + ownerQuery({ select: 'local_date,moving_s,activity_sources(provider_deleted_at)', dedupe_status: 'eq.distinct', sport: 'neq.FOLK_DANCE',
        local_date: 'gte.' + shift(today, -89), order: 'local_date.desc', limit: '1000' })),
    db.data<{ sleep_seconds: number | null; resting_hr_bpm: number | null }[]>('daily_wellness?' + ownerQuery({
      select: 'sleep_seconds,resting_hr_bpm', provider: 'eq.intervals_icu', local_date: 'gte.' + sevenDays, limit: '7' })),
    db.data<{ local_date: string; end_date: string | null; event_type: string; cancelled_at: string | null }[]>('personal_events?' + ownerQuery({
      select: 'local_date,end_date,event_type,cancelled_at', or: '(local_date.gte.' + today + ',end_date.gte.' + today + ')' })),
    db.data<{ recurrence: { weekday?: number }; effective_from: string; effective_until: string | null }[]>('schedule_rules?' + ownerQuery({
      select: 'recurrence,effective_from,effective_until', rule_type: 'eq.folk_dance' })),
    db.data<{ settings: { availability?: { weekday: number }[] } }[]>('athlete_settings?' + ownerQuery({
      select: 'settings', order: 'version.desc', limit: '1' })),
    db.data<{ last_sync_at: string | null; export_enabled: boolean }[]>('integration_accounts?' + ownerQuery({
      select: 'last_sync_at,export_enabled', provider: 'eq.intervals_icu', limit: '1' })),
    db.data<{ id: string }[]>('active_restrictions?' + ownerQuery({ select: 'id', effective_at: 'lte.' + new Date().toISOString(), released_at: 'is.null', limit: '1' })),
    db.data<NativeWorkout[]>('workout_sessions?' + ownerQuery({ select: 'local_date,gym_workout,gym_sets,strength_result',
      status: 'eq.completed', gym_workout: 'not.is.null', local_date: 'gte.' + shift(today, -35), order: 'local_date.desc', limit: '200' })),
    db.data<{ time_zone: string }[]>('user_preferences?' + ownerQuery({ select: 'time_zone', limit: '1' })),
  ]);
  const native = workoutRows.filter(row => row.gym_workout);
  const finished = new Map(native.flatMap(row => row.gym_workout.mode === 'scheduled'
    ? [[row.gym_workout.schedule.entryId, row] as const] : []));
  const scheduled = plan.sessions.filter(row => row.status !== 'skipped' && !row.linkedActivityId && !finished.has('cloud-plan/' + row.id));
  const early = native.flatMap(row => {
    const workout = row.gym_workout;
    if (workout.mode !== 'scheduled' || !workout.schedule.planRevision || !workout.training || !row.gym_sets?.length ||
      row.local_date >= workout.schedule.date || row.local_date < shift(today, -2)) return [];
    return [{ day: row.local_date, muscles: workout.training.muscles, hard: (row.strength_result?.difficulty ?? 0) >= 4 }];
  });
  const recoveryConflict = (session: Scheduled, day: string) => early.some(work => strengthRecoveryConflict({
    day, sport: session.sport, muscles: session.sport === 'STRENGTH' ? focusGroups(session) : [],
    demanding: demanding(session),
  }, work));
  const danceOn = (day: string) => {
    const specific = events.filter(e => e.event_type === 'folk_dance' && e.local_date === day);
    return specific.length ? specific.some(e => !e.cancelled_at)
      : dance.some(r => r.recurrence?.weekday === weekday(day) && r.effective_from <= day && (!r.effective_until || r.effective_until >= day));
  };
  const conflicts = (session: Scheduled, day: string) =>
    events.some(e => !e.cancelled_at && e.local_date <= day && (e.end_date ?? e.local_date) >= day)
    || danceOn(day) || (session.sport === 'RUN_OUTDOOR' && danceOn(shift(day, 1)));
  const days = new Set(profile[0]?.settings?.availability?.map(row => row.weekday) ?? []);
  const proposals: Recommendation[] = [];
  const start = 'startsOn' in plan ? plan.startsOn : undefined;
  const end = 'endsBefore' in plan ? plan.endsBefore : undefined;
  if (plan.revisionId) for (const session of scheduled) {
    const recovery = recoveryConflict(session, session.day);
    if (session.day < today || session.day === today && !recovery || !recovery && !conflicts(session, session.day)) continue;
    const target = [1, -1, 2, 3].map(n => shift(session.day,n)).find(date => !restrictions.length && start && end && date > today && date >= start && date < end
      && days.has(weekday(date)) && !conflicts(session,date) && !recoveryConflict(session, date) && scheduled.every(row =>
        row.id === session.id || (row.day !== date && !(demanding(session) && demanding(row)
          && row.day >= shift(date,-1) && row.day <= shift(date,1)))));
    proposals.push({ sessionId: session.id, day: session.day, title: session.title, revisionId: plan.revisionId,
      reason: recovery ? 'An early strength session loaded the same muscles. Review the recovery gap before this workout.'
        : 'The approved workout now overlaps a calendar commitment or a protected recovery day.',
      target: target ?? null });
  }
  const observed = activity.filter(row => !row.activity_sources?.length
    || row.activity_sources.some(source => !source.provider_deleted_at));
  const recent = observed.filter(row => row.local_date >= sevenDays);
  const moving = recent.flatMap(row => row.moving_s == null ? [] : [row.moving_s]);
  const planDays = scheduled.filter(row => row.day >= today && row.day <= shift(today,6));
  const duration = planDays.map(row => (row.workout as { durationRangeS?: number[] })?.durationRangeS);
  const approvedAt = 'approvedAt' in plan ? plan.approvedAt : undefined;
  const approvedOn = approvedAt ? new Intl.DateTimeFormat('sv-SE', {
    timeZone: preferences[0]?.time_zone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(approvedAt)) : undefined;
  const consistency = computeForthScore({ asOfDate: today, protocolId: 'forth', sessions: plan.sessions.map(row => {
    const recorded = finished.get('cloud-plan/' + row.id);
    const done = !!row.linkedActivityId || !!recorded && (row.sport !== 'STRENGTH' || !!recorded.gym_sets?.length);
    return { id: row.id, date: row.day, approvedBeforeDue: !!approvedOn && approvedOn <= row.day,
      status: row.status === 'skipped' ? 'EXEMPT' : done ? 'DONE' : 'UNKNOWN' };
  }) }).components.consistency;
  return { consistency, strengthLogged: native.filter(row => row.gym_workout.training && row.local_date >= sevenDays && row.gym_sets?.length).length,
    revisionId: plan.revisionId, decisions, proposals, restricted: restrictions.length > 0,
    syncAt: accounts[0]?.last_sync_at ?? null, exportEnabled: accounts[0]?.export_enabled ?? false,
    matches: plan.sessions.filter(s => !!s.linkedActivityId).length, skipped: plan.sessions.filter(s => s.status === 'skipped').length,
    recent: recent.length, history: observed.length, movingCount: moving.length, movingSeconds: moving.reduce((a,b) => a+b,0),
    wellnessDays: wellness.filter(row => row.sleep_seconds != null || row.resting_hr_bpm != null).length,
    planned: planDays.length, plannedMinutes: duration.length && duration.every(item => item?.length === 2)
      ? [0,1].map(i => Math.round(duration.reduce((sum,item) => sum + item![i],0)/60)) : null };
}

export async function applyEngineMove(db: Supabase, today: string, data: Record<string, unknown>) {
  const review = await readEngineReview(db, today);
  const proposal = review.proposals.find(item => item.sessionId === data.sessionId && item.revisionId === data.revisionId
    && item.target === data.target && item.target);
  if (!proposal) throw new ApiError(409, 'PROPOSAL_CHANGED', 'The calendar changed. Reload the recommendation.');
  return changePlanSession(db,today,{revisionId:proposal.revisionId,sessionId:proposal.sessionId,
    mutationId:data.mutationId,day:proposal.target,title:proposal.title,cancel:false});
}

export async function undoEngineMove(db: Supabase, today: string, data: Record<string, unknown>) {
  if (typeof data.decisionId !== 'string' || !uuid.test(data.decisionId)) throw new ApiError(400,'INVALID_DECISION','Choose a decision.');
  const query = new URLSearchParams({user_id:'eq.'+db.owner,id:'eq.'+data.decisionId,select:'id,revision_id,diff'});
  const [decision] = await db.data<Decision[]>('decisions?'+query);
  const before = decision?.diff?.before;
  if (!before || before.status !== 'scheduled' || before.day < today) {
    throw new ApiError(409,'UNDO_UNAVAILABLE','This decision can no longer be reversed.');
  }
  return changePlanSession(db,today,{revisionId:decision.revision_id,sessionId:decision.diff.sessionId,
    mutationId:data.mutationId,day:before.day,title:before.title,cancel:false});
}

