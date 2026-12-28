import { gymPairCandidates } from '../../../packages/engine-core/src/gymActivityPairing';
import { ApiError, uuid } from './http';
import type { Supabase } from './supabase';

type Workout = { id: string; revision: number; started_at: string; finished_at: string; gym_sets: unknown[] | null };
type Wearable = { id: string; version: number; sport: string; started_at: string | null; elapsed_s: number | null; avg_hr_bpm: number | null };
type Pair = { session_id: string; activity_id: string; active: boolean; origin: 'automatic' | 'manual' };
const hour = 3_600_000;

async function evidence(db: Supabase, from: number, to: number) {
  const timing = (params: Record<string, string>) => {
    const query = new URLSearchParams(params);
    query.append('started_at', 'gte.' + new Date(from).toISOString());
    query.append('started_at', 'lte.' + new Date(to).toISOString());
    return query;
  };
  const gym = timing({ select: 'id,revision,started_at,finished_at,gym_sets', status: 'eq.completed', gym_workout: 'not.is.null', limit: '500' });
  const imported = timing({
    select: 'id,version,sport,started_at,elapsed_s,avg_hr_bpm,activity_sources!inner(provider)',
    sport: 'eq.STRENGTH', dedupe_status: 'eq.distinct', 'activity_sources.provider': 'eq.intervals_icu',
    'activity_sources.provider_deleted_at': 'is.null', limit: '500',
  });
  const [workouts, activities] = await Promise.all([
    db.data<Workout[]>('workout_sessions?' + gym), db.data<Wearable[]>('activities?' + imported),
  ]);
  if (!workouts.length || !activities.length || workouts.length === 500 || activities.length === 500) return { activities, candidates: [] };
  // The SQL function checks both active slots again under the owner lock.
  const pairQuery = new URLSearchParams({ select: 'session_id,activity_id,active,origin',
    session_id: 'in.(' + workouts.map(row => row.id).join(',') + ')', limit: '1000' });
  const pairs = await db.data<Pair[]>('gym_activity_pairs?' + pairQuery);
  const sessions = new Set(pairs.filter(pair => pair.active).map(pair => pair.session_id));
  const used = new Set(pairs.filter(pair => pair.active).map(pair => pair.activity_id));
  const rejected = new Set(pairs.filter(pair => !pair.active).map(pair => pair.session_id + '/' + pair.activity_id));
  const candidates = gymPairCandidates(workouts.filter(row => row.gym_sets?.length && !sessions.has(row.id))
    .map(row => ({ id: row.id, revision: row.revision, start: row.started_at, end: row.finished_at })),
  activities.filter(row => !used.has(row.id)).map(row => ({ id: row.id, version: row.version, sport: row.sport,
    start: row.started_at, elapsedSeconds: row.elapsed_s })));
  return { activities, candidates: candidates.map(candidate => ({ ...candidate,
    automatic: candidate.automatic && pairs.length < 1000 && !rejected.has(candidate.sessionId + '/' + candidate.activityId),
  })) };
}

async function save(db: Supabase, session: string, activity: string, revision: number, version: number, action: string) {
  return db.rpc<string>('forth_change_gym_activity_pair', {
    p_session: session, p_activity: activity, p_workout_revision: revision, p_activity_version: version, p_action: action,
  });
}

export async function pairRecentGymWorkouts(db: Supabase, start?: string, end?: string) {
  const latest = end ? Date.parse(end) : Date.now();
  const earliest = start ? Date.parse(start) : latest - 35 * 24 * hour;
  if (!Number.isFinite(earliest) || !Number.isFinite(latest)) return;
  const { candidates } = await evidence(db, earliest - hour, latest + hour);
  for (const candidate of candidates.filter(item => item.automatic)) {
    await save(db, candidate.sessionId, candidate.activityId, candidate.workoutRevision, candidate.activityVersion, 'automatic');
  }
}

export async function readGymPairReview(db: Supabase, id: string | null) {
  if (!id || !uuid.test(id)) throw new ApiError(400, 'INVALID_SESSION_ID', 'Choose a workout.');
  const [workout] = await db.data<Workout[]>('workout_sessions?' + new URLSearchParams({
    id: 'eq.' + id, status: 'eq.completed', gym_workout: 'not.is.null', select: 'id,started_at',
  }));
  if (!workout) throw new ApiError(404, 'WORKOUT_NOT_FOUND', 'This workout is unavailable.');
  const [pair] = await db.data<Pair[]>('gym_activity_pairs?' + new URLSearchParams({
    session_id: 'eq.' + id, active: 'eq.true', select: 'session_id,activity_id,origin',
  }));
  if (pair) {
    const [linked] = await db.data<(Wearable & { activity_sources?: { provider_deleted_at: string | null }[] })[]>('activities?' + new URLSearchParams({
      id: 'eq.' + pair.activity_id, select: 'id,started_at,elapsed_s,avg_hr_bpm,activity_sources(provider_deleted_at)',
      'activity_sources.provider': 'eq.intervals_icu',
    }));
    if (!linked) return { linked: null, candidates: [] };
    const { activity_sources, ...metrics } = linked;
    return { linked: { ...metrics, origin: pair.origin,
      sourceUnavailable: !activity_sources?.some(source => !source.provider_deleted_at) }, candidates: [] };
  }
  const start = Date.parse(workout.started_at);
  const { activities, candidates } = await evidence(db, start - hour, start + hour);
  return { linked: null, candidates: candidates.filter(candidate => candidate.sessionId === id).slice(0, 10)
    .map(candidate => {
      const wearable = activities.find(row => row.id === candidate.activityId)!;
      return { ...candidate, start: wearable.started_at, elapsedSeconds: wearable.elapsed_s, averageHeartRate: wearable.avg_hr_bpm };
    }) };
}

export async function changeGymPair(db: Supabase, input: Record<string, unknown>) {
  const { sessionId, activityId, workoutRevision, activityVersion, action } = input;
  if (typeof sessionId !== 'string' || !uuid.test(sessionId) || typeof activityId !== 'string' || !uuid.test(activityId)
    || (action !== 'link' && action !== 'unlink')
    || (action === 'link' && (typeof workoutRevision !== 'number' || !Number.isSafeInteger(workoutRevision)
      || typeof activityVersion !== 'number' || !Number.isSafeInteger(activityVersion)))) {
    throw new ApiError(400, 'INVALID_PAIR', 'Choose a valid workout and activity.');
  }
  const result = await save(db, sessionId, activityId, typeof workoutRevision === 'number' ? workoutRevision : 0,
    typeof activityVersion === 'number' ? activityVersion : 0, action === 'link' ? 'manual' : 'unlink');
  if (result !== 'saved') throw new ApiError(409, 'PAIR_CHANGED', 'The workout or activity changed. Review the available matches again.');
  return readGymPairReview(db, sessionId);
}
