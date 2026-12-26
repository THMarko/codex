import { analyseHistory, analyseWorkouts, type WorkoutAnalysisInput } from '../../../packages/engine-core/src/index';
import type { Sport } from '../../../packages/engine-core/src/history';
import type { Workout } from '../../../packages/engine-core/src/workouts';
import { ApiError, uuid } from './http';
import type { Supabase } from './supabase';

type Session = { logical_session_id: string; local_date: string; title: string; sport: Sport; workout: Workout };
type Source = { source_id: string; paired_event_id: number | null };
type Activity = {
  id: string; local_date: string; sport: Sport; started_at: string | null; known_at: string; version: number;
  distance_m: number | null; elapsed_s: number | null; moving_s: number | null; avg_hr_bpm: number | null;
  activity_sources: Source[];
};
type Link = { logical_session_id: string; activity_id: string; source: 'manual' | 'automatic'; confidence: number };

const shift = (day: string, amount: number) => new Date(Date.parse(day) + amount * 86_400_000).toISOString().slice(0, 10);

async function matchingData(db: Supabase, today: string, revisionId?: string) {
  const owner = 'eq.' + db.owner;
  const versions = new URLSearchParams({ user_id: owner, is_active: 'eq.true', select: 'id,starts_on,ends_before' });
  if (revisionId) versions.set('id', 'eq.' + revisionId);
  const [revision] = await db.data<{ id: string; starts_on: string; ends_before: string }[]>('plan_revisions?' + versions);
  if (!revision || revision.starts_on > today) return null;
  const sessions = new URLSearchParams({
    user_id: owner, revision_id: 'eq.' + revision.id, status: 'eq.scheduled', local_date: 'lte.' + today,
    select: 'logical_session_id,local_date,title,sport,workout',
  });
  const activities = new URLSearchParams({
    user_id: owner, dedupe_status: 'eq.distinct', local_date: 'gte.' + shift(revision.starts_on, -3),
    'activity_sources.provider': 'eq.intervals_icu', 'activity_sources.provider_deleted_at': 'is.null', limit: '1000',
    select: 'id,local_date,sport,started_at,known_at,version,distance_m,elapsed_s,moving_s,avg_hr_bpm,activity_sources!inner(source_id,paired_event_id)',
  });
  activities.append('local_date', 'lte.' + (today < shift(revision.ends_before, 2) ? today : shift(revision.ends_before, 2)));
  const [scheduled, completed] = await Promise.all([
    db.data<Session[]>('plan_session_versions?' + sessions), db.data<Activity[]>('activities?' + activities),
  ]);
  if (!scheduled.length || completed.length === 1000) return null;
  const filters = new URLSearchParams({
    user_id: owner, logical_session_id: 'in.(' + scheduled.map(row => row.logical_session_id).join(',') + ')',
  });
  const [current, exclusions, links] = await Promise.all([
    db.data<Link[]>('activity_matches?' + new URLSearchParams({ ...Object.fromEntries(filters), is_current: 'eq.true',
      select: 'logical_session_id,activity_id,source,confidence' })),
    db.internalData<{ logical_session_id: string; activity_id: string }[]>('intervals_match_exclusions', filters),
    db.data<{ logical_session_id: string; remote_id: string | null }[]>('external_session_links?' + filters),
  ]);
  const canonical = analyseHistory({
    userId: db.owner, localToday: today, cutoff: new Date().toISOString(),
    activitySummaries: completed.flatMap(row => row.activity_sources.slice(0, 1).map(({ source_id }) => ({
      id: row.id, userId: db.owner, source: 'intervals_icu', sourceId: source_id, localDate: row.local_date,
      knownAt: new Date(row.known_at).toISOString(), startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
      sport: row.sport, dataVersion: row.version, distanceM: row.distance_m, elapsedS: row.elapsed_s,
      movingS: row.moving_s, avgHrBpm: row.avg_hr_bpm,
      sessionS: row.elapsed_s != null && row.moving_s != null && row.elapsed_s >= row.moving_s
        && row.elapsed_s - row.moving_s <= 90 ? row.elapsed_s : null,
    }))),
  });
  const duplicateIds = new Set(canonical.duplicatesForReview.flatMap(row => row.activityIds));
  const byEvent = new Map(links.flatMap(link => link.remote_id ? [[link.remote_id, link.logical_session_id]] : []));
  const sessionsById = new Map(scheduled.map(session => [session.logical_session_id, session]));
  const exact: { sessionId: string; activityId: string; day: string }[] = [];
  for (const row of completed) {
    const eventId = row.activity_sources[0]?.paired_event_id;
    const sessionId = eventId == null ? undefined : byEvent.get(String(eventId));
    const session = sessionId ? sessionsById.get(sessionId) : undefined;
    if (session && row.sport === session.sport && row.local_date >= shift(session.local_date, -3)
      && row.local_date <= shift(session.local_date, 3)) {
      exact.push({ sessionId: session.logical_session_id, activityId: row.id, day: row.local_date });
    }
  }
  const confirmedDates = new Map(exact.map(row => [row.sessionId, row.day]));
  const input: WorkoutAnalysisInput = {
    userId: db.owner, plan: { userId: db.owner, sessions: scheduled.map(row => ({
      id: row.logical_session_id, date: row.local_date, workout: row.workout,
      approvedMoveDate: confirmedDates.get(row.logical_session_id),
    })) },
    activities: canonical.activities.filter(row => !duplicateIds.has(row.id)),
    links: [
      ...current.map(row => ({ sessionId: row.logical_session_id, activityId: row.activity_id, source: 'MANUAL' as const })),
      ...exact.map(row => ({ ...row, source: 'EXTERNAL' as const })),
    ],
    excludedPairs: exclusions.map(row => ({ sessionId: row.logical_session_id, activityId: row.activity_id })),
  };
  return { revisionId: revision.id, scheduled, completed, current, exclusions, analysis: analyseWorkouts(input) };
}

export async function matchImportedWorkouts(db: Supabase, today: string) {
  const data = await matchingData(db, today);
  if (!data) return;
  const alreadyMatched = new Set(data.current.map(row => row.logical_session_id));
  const candidates = data.analysis.sessions.flatMap(row => row.activityId && !alreadyMatched.has(row.sessionId)
    ? [{ session_id: row.sessionId, activity_id: row.activityId, confidence: row.score ?? 1 }] : []);
  if (candidates.length) await db.rpc('forth_apply_intervals_matches', { p_revision_id: data.revisionId, p_matches: candidates });
}

export async function readMatchReview(db: Supabase, today: string, revisionId: string | null, sessionId: string | null) {
  if (!revisionId || !uuid.test(revisionId) || !sessionId || !uuid.test(sessionId)) {
    throw new ApiError(400, 'INVALID_MATCH', 'Choose a planned workout.');
  }
  const data = await matchingData(db, today, revisionId);
  const session = data?.scheduled.find(row => row.logical_session_id === sessionId);
  if (!data || !session) return { current: null, candidates: [], ambiguous: false };
  const current = data.current.find(row => row.logical_session_id === sessionId) ?? null;
  const reserved = new Set(data.current.filter(row => row.logical_session_id !== sessionId).map(row => row.activity_id));
  const candidates = data.completed.filter(row => row.sport === session.sport && !reserved.has(row.id)
    && row.local_date >= shift(session.local_date, -3) && row.local_date <= shift(session.local_date, 3))
    .map(row => ({ id: row.id, day: row.local_date, distanceM: row.distance_m, movingS: row.moving_s, startedAt: row.started_at }));
  return { current, candidates, ambiguous: data.analysis.conflicts.some(row =>
    row.sessionId === sessionId && row.reason === 'AMBIGUOUS_MATCH') };
}

export async function updateWorkoutMatch(db: Supabase, input: Record<string, unknown>) {
  const { revisionId, sessionId, activityId, currentActivityId } = input;
  if (typeof revisionId !== 'string' || !uuid.test(revisionId) || typeof sessionId !== 'string' || !uuid.test(sessionId)
    || (activityId !== null && (typeof activityId !== 'string' || !uuid.test(activityId)))
    || (currentActivityId !== null && (typeof currentActivityId !== 'string' || !uuid.test(currentActivityId)))) {
    throw new ApiError(400, 'INVALID_MATCH', 'Choose a planned and completed workout.');
  }
  if (!await db.rpc<boolean>('forth_change_intervals_match', { p_revision_id: revisionId, p_session_id: sessionId,
    p_activity_id: activityId, p_current_activity_id: currentActivityId })) {
    throw new ApiError(409, 'MATCH_CHANGED', 'The workout changed. Reopen it before changing the match.');
  }
  return { updated: true };
}
