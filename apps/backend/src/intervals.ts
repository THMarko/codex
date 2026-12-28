import { compileIntervalsWorkout, IntervalsClient, IntervalsError, type IntervalsPlannedWorkout } from '../../../packages/intervals/src/index';
import { ApiError, calendarDay, uuid } from './http';
import { historyStart, maxHistoryDays } from '../../../packages/intervals/src/historyRange';
import { Supabase } from './supabase';
import { activityDetailFormatVersion, type ActivityDetail } from '../../../packages/intervals/src/detail';

export function integrationError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof IntervalsError) {
    if (error.code === 'CONFIGURATION') return new ApiError(503, 'INTERVALS_NOT_CONFIGURED', 'Check the Intervals.icu server secret.');
    if (error.code === 'INVALID_INPUT') return new ApiError(422, 'UNSUPPORTED_WORKOUT', 'Intervals.icu cannot represent one of these workouts.');
    if (error.upstreamStatus === 429) return new ApiError(429, 'INTERVALS_RATE_LIMITED', 'Intervals.icu has limited requests. Try again later.', error.retryAfterSeconds ?? 30);
    if (error.upstreamStatus === 401 || error.upstreamStatus === 403) {
      return new ApiError(502, 'INTERVALS_ACCESS_DENIED', 'Check the Intervals.icu connection and its permissions.');
    }
    return new ApiError(502, 'INTERVALS_REQUEST_FAILED', 'Intervals.icu could not complete the request.');
  }
  return new ApiError(500, 'INTERNAL_ERROR', 'FORTH could not complete the request.');
}

export async function importIntervals(db: Supabase, client: IntervalsClient, { from, toExclusive }: Record<string, unknown>) {
  if (!calendarDay(from) || !calendarDay(toExclusive) || from < '1900-01-01'
    || Date.parse(toExclusive) - Date.parse(from) > maxHistoryDays * 86_400_000
    || from >= toExclusive) throw new ApiError(400, 'INVALID_RANGE', 'Choose a valid period of up to one year.');

  const runId = await db.rpc<string | null>('begin_intervals_sync', { p_oldest: from, p_newest: toExclusive });
  if (!runId) throw new ApiError(429, 'SYNC_BUSY', 'A sync is in progress or recently completed. Try again shortly.', 30);
  try {
    const [activities, wellness] = await Promise.all([client.getActivities({ from, toExclusive }), client.getWellness({ from, toExclusive })]);
    const complete = [activities.quality, wellness.quality].every(q =>
      q.rejected === 0 && q.conflicts === 0 && q.restricted === 0 && q.invalidMetrics === 0);
    const deleted = complete
      ? await confirmProviderDeletions(db, client, from, toExclusive, new Set(activities.records.map(a => a.sourceId)))
      : [];
    const saved = await db.rpc<{ activities: number; wellness: number }>('forth_finish_intervals_refresh', {
      p_deleted: deleted,
      p_run_id: runId, p_activities: activities.records, p_wellness: wellness.records,
      p_quality: {
        activitiesReceived: activities.quality.received, activitiesRejected: activities.quality.rejected, activitiesDuplicates: activities.quality.duplicates,
        activitiesConflicts: activities.quality.conflicts, activitiesInvalidMetrics: activities.quality.invalidMetrics,
        activitiesRestricted: activities.quality.restricted, restrictedDays: activities.quality.restrictedDays,
        wellnessReceived: wellness.quality.received, wellnessRejected: wellness.quality.rejected, wellnessDuplicates: wellness.quality.duplicates,
        wellnessConflicts: wellness.quality.conflicts, wellnessInvalidMetrics: wellness.quality.invalidMetrics,
        wellnessEmpty: wellness.quality.empty,
      },
    });
    return { activities: { saved: saved.activities, quality: activities.quality }, wellness: { saved: saved.wellness, quality: wellness.quality } };
  } catch (error) {
    const safe = integrationError(error);
    await db.rpc('fail_intervals_sync', { p_run_id: runId, p_error_code: safe.code,
      p_retry_after_seconds: safe.retryAfter ?? 0 }).catch(() => {});
    throw safe;
  }
}

export type ImportedWorkout = {
  id: string; sport: string; local_date: string; distance_m: number | null; moving_s: number | null;
  elapsed_s: number | null; avg_hr_bpm: number | null; ascent_m: number | null; providerLoad?: number;
  started_at?: string | null; pairedGymSessionId?: string;
};
export type ImportedWeight = { local_date: string; weight_kg: number };
export type ImportedBodyFat = { local_date: string; body_fat_percent: number };
export type TodayEvidence = {
  wellness: { local_date: string; sleep_seconds: number | null; steps: number | null }[];
  recovery: { local_date: string; state: string } | null;
  score: { local_date: string; value: number | null; protocol_version: string } | null;
  unavailable?: ('wellness' | 'recovery' | 'score')[];
};
type BodyComposition = { local_date: string; weight_kg: number | null; body_fat_percent: number | null };

type HistoryRow = ImportedWorkout & {
  activity_sources?: { provider_training_load: number | null }[];
  gym_activity_pairs?: { active: boolean; session_id: string }[];
};

function importedWorkoutQuery(owner: string) {
  return new URLSearchParams({
    user_id: 'eq.' + owner,
    select: 'id,sport,local_date,started_at,distance_m,moving_s,elapsed_s,avg_hr_bpm,ascent_m,activity_sources!inner(provider,provider_training_load),gym_activity_pairs(active,session_id)',
    'activity_sources.provider': 'eq.intervals_icu',
    'activity_sources.provider_deleted_at': 'is.null',
    dedupe_status: 'eq.distinct',
  });
}

function importedWorkout({ activity_sources, gym_activity_pairs, ...row }: HistoryRow): ImportedWorkout {
  const providerLoad = activity_sources?.[0]?.provider_training_load;
  const pair = gym_activity_pairs?.find(item => item.active);
  return { ...row, ...(providerLoad == null ? {} : { providerLoad }), ...(pair ? { pairedGymSessionId: pair.session_id } : {}) };
}

export async function readIntervalsHistory(db: Supabase, through: string | null, includeToday = false) {
  if (!calendarDay(through) || through < '1901-01-01') throw new ApiError(400, 'INVALID_RANGE', 'Choose a valid history date.');
  const oldest = historyStart(through);
  const filters = new URLSearchParams({ user_id: `eq.${db.owner}`, local_date: `gte.${oldest}` });
  filters.append('local_date', `lte.${through}`);
  const activities = importedWorkoutQuery(db.owner);
  activities.set('local_date', 'gte.' + oldest);
  activities.append('local_date', 'lte.' + through);
  activities.set('order', 'id.asc');
  activities.set('limit', '500');
  const wellness = new URLSearchParams(filters);
  wellness.set('select', 'local_date,weight_kg,body_fat_percent');
  wellness.set('order', 'local_date.asc');
  wellness.set('provider', 'eq.intervals_icu');
  wellness.set('or', '(weight_kg.not.is.null,body_fat_percent.not.is.null)');
  wellness.set('limit', String(maxHistoryDays));
  const [firstPage, weights, today] = await Promise.all([
    db.data<HistoryRow[]>(`activities?${activities}`),
    db.data<BodyComposition[]>(`daily_wellness?${wellness}`),
    includeToday ? readTodayEvidence(db, through) : null,
  ]);
  const workouts = [...firstPage];
  let page = firstPage;
  while (page.length === 500) {
    activities.set('id', `gt.${page[page.length - 1].id}`);
    page = await db.data<HistoryRow[]>(`activities?${activities}`);
    workouts.push(...page);
  }
  return {
    userId: db.owner, workouts: workouts.map(importedWorkout),
    weights: weights.flatMap(row => row.weight_kg == null ? [] : [{ local_date: row.local_date, weight_kg: row.weight_kg }]),
    bodyFat: weights.flatMap(row => row.body_fat_percent == null ? []
      : [{ local_date: row.local_date, body_fat_percent: row.body_fat_percent }]),
    ...(today ? { today } : {}),
  };
}

async function readTodayEvidence(db: Supabase, through: string): Promise<TodayEvidence> {
  const since = new Date(Math.max(Date.parse('0001-01-01'), Date.parse(through) - 6 * 86_400_000)).toISOString().slice(0, 10);
  const range = new URLSearchParams({ local_date: 'gte.' + since, order: 'local_date.desc', limit: '7' });
  range.append('local_date', 'lte.' + through);
  const snapshot = new URLSearchParams({ local_date: 'lte.' + through });
  const [wellness, recoveryRows, scoreRows] = await Promise.allSettled([
    db.data<TodayEvidence['wellness']>('daily_wellness?select=local_date,sleep_seconds,steps&provider=eq.intervals_icu&' + range),
    db.data<{ local_date: string; recovery: { state?: unknown } }[]>('recovery_snapshots?select=local_date,recovery&order=local_date.desc,known_at.desc&limit=1&' + snapshot),
    db.data<NonNullable<TodayEvidence['score']>[]>('score_snapshots?select=local_date,value,protocol_version&order=local_date.desc,cutoff.desc,protocol_version.asc&limit=1&' + snapshot),
  ]);
  const recovery = recoveryRows.status === 'fulfilled' ? recoveryRows.value[0] : null;
  const unavailable: NonNullable<TodayEvidence['unavailable']> = [];
  if (wellness.status === 'rejected') unavailable.push('wellness');
  if (recoveryRows.status === 'rejected') unavailable.push('recovery');
  if (scoreRows.status === 'rejected') unavailable.push('score');
  return {
    wellness: wellness.status === 'fulfilled' ? wellness.value : [],
    recovery: typeof recovery?.recovery?.state === 'string' ? { local_date: recovery.local_date, state: recovery.recovery.state } : null,
    score: scoreRows.status === 'fulfilled' ? scoreRows.value[0] ?? null : null,
    ...(unavailable.length ? { unavailable } : {}),
  };
}

export type OlderWorkoutPage = { userId: string; workouts: ImportedWorkout[]; nextCursor: string | null };

const archivePageSize = 50;
const archiveStartTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function archiveCursorFilter(cursor: string, before: string) {
  const [cutoff, date, start, id, extra] = cursor.split('~');
  if (cutoff !== before || !calendarDay(date) || date >= before || extra !== undefined || !uuid.test(id ?? '')
    || (start !== '' && (!archiveStartTime.test(start) || !calendarDay(start.slice(0, 10)) || !Number.isFinite(Date.parse(start))))) {
    throw new ApiError(400, 'INVALID_HISTORY_CURSOR', 'Choose a valid workout history page.');
  }
  const sameDay = 'local_date.eq.' + date;
  const earlierOnDay = start
    ? 'or(started_at.lt."' + start + '",started_at.is.null,and(started_at.eq."' + start + '",id.gt.' + id + '))'
    : 'started_at.is.null,id.gt.' + id;
  return '(local_date.lt.' + date + ',and(' + sameDay + ',' + earlierOnDay + '))';
}

export async function readOlderIntervalsWorkouts(db: Supabase, before: string | null, cursor: string | null): Promise<OlderWorkoutPage> {
  if (!calendarDay(before)) throw new ApiError(400, 'INVALID_RANGE', 'Choose a valid workout history cutoff.');
  const query = importedWorkoutQuery(db.owner);
  query.set('local_date', 'lt.' + before);
  query.set('order', 'local_date.desc,started_at.desc.nullslast,id.asc');
  query.set('limit', String(archivePageSize + 1));
  if (cursor !== null) query.set('or', archiveCursorFilter(cursor, before));
  const rows = await db.data<HistoryRow[]>('activities?' + query);
  const workouts = rows.slice(0, archivePageSize).map(importedWorkout);
  const last = workouts[archivePageSize - 1];
  return {
    userId: db.owner,
    workouts,
    nextCursor: rows.length > archivePageSize ? [before, last.local_date, last.started_at ?? '', last.id].join('~') : null,
  };
}

type ExportClaim =
  | { status: 'claimed'; runId: string; sessions: IntervalsPlannedWorkout[] }
  | { status: 'disabled' | 'conflict' | 'empty' | 'busy' | 'complete' };

export async function exportIntervals(db: Supabase, client: IntervalsClient, revisionId: unknown) {
  if (typeof revisionId !== 'string' || !uuid.test(revisionId)) throw new ApiError(400, 'INVALID_REVISION', 'Choose an approved revision.');
  const claim = await db.rpc<ExportClaim>('claim_intervals_export', { p_revision_id: revisionId });
  if (claim.status === 'complete') return { status: 'already_exported' };
  if (claim.status === 'disabled') throw new ApiError(403, 'EXPORT_DISABLED', 'Intervals.icu export is disabled.');
  if (claim.status === 'busy') throw new ApiError(429, 'EXPORT_BUSY', 'An export is already in progress.', 30);
  if (claim.status !== 'claimed') throw new ApiError(409, 'NO_EXPORTABLE_REVISION', 'This revision has no active, approved workouts to export.');
  try {
    const byExternalId = new Map(claim.sessions.map(session => [compileIntervalsWorkout(session).external_id, session.logicalSessionId]));
    const records = [];
    for (let offset = 0; offset < claim.sessions.length; offset += 20) {
      const batch = await client.upsertWorkouts(claim.sessions.slice(offset, offset + 20));
      records.push(...batch.records.map(row => ({ ...row, logicalSessionId: byExternalId.get(row.externalId) })));
    }
    await db.rpc('complete_intervals_export', { p_run_id: claim.runId, p_results: records });
    return { status: 'exported', count: records.length };
  } catch (error) {
    const safe = integrationError(error);
    await db.rpc('fail_intervals_export', { p_run_id: claim.runId, p_error_code: safe.code,
      p_retry_after_seconds: safe.retryAfter ?? 0 }).catch(() => {});
    throw safe;
  }
}


type IntervalSources = { source_id: string; stream_types?: string[] };
type IntervalActivityRow = { id: string; local_date: string; version: number; activity_sources: IntervalSources[] };

async function confirmProviderDeletions(
  db: Supabase, client: IntervalsClient, from: string, toExclusive: string, seen: Set<string>
) {
  const query = new URLSearchParams({
    select: 'id,local_date,activity_sources!inner(source_id)', user_id: 'eq.' + db.owner,
    local_date: 'gte.' + from, 'activity_sources.provider': 'eq.intervals_icu',
    'activity_sources.provider_deleted_at': 'is.null', order: 'id.asc', limit: '500',
  });
  query.append('local_date', 'lt.' + toExclusive);
  const candidates: string[] = [];
  for (;;) {
    const rows = await db.data<IntervalActivityRow[]>('activities?' + query);
    for (const row of rows) for (const source of row.activity_sources) {
      if (!seen.has(source.source_id) && candidates.length < 8) candidates.push(source.source_id);
    }
    if (rows.length < 500 || candidates.length === 8) break;
    query.set('id', 'gt.' + rows[rows.length - 1].id);
  }
  const checks = await Promise.allSettled(candidates.map(async id => await client.activityExists(id) ? null : id));
  return checks.flatMap(check => check.status === 'fulfilled' && check.value !== null ? [check.value] : []);
}

type RefreshAccount = { last_sync_at: string | null; retry_after: string | null; state: string; export_enabled: boolean };
export async function readIntervalsStatus(db: Supabase) {
  const query = new URLSearchParams({
    user_id: 'eq.' + db.owner, provider: 'eq.intervals_icu', select: 'last_sync_at,retry_after,state,export_enabled',
  });
  const [account] = await db.data<RefreshAccount[]>('integration_accounts?' + query);
  return account;
}

const dayMs = 86_400_000;
export async function refreshIntervals(db: Supabase, client: IntervalsClient, through: string, force: boolean) {
  const account = await readIntervalsStatus(db);
  if (account?.state === 'disabled') return { state: 'disabled', lastSyncAt: account.last_sync_at };
  const now = Date.now();
  if (account?.retry_after && Date.parse(account.retry_after) > now) {
    return { state: 'deferred', lastSyncAt: account.last_sync_at };
  }
  if (!force && account?.last_sync_at && now - Date.parse(account.last_sync_at) < 15 * 60_000) {
    return { state: 'current', lastSyncAt: account.last_sync_at };
  }
  const query = new URLSearchParams({
    user_id: 'eq.' + db.owner, provider: 'eq.intervals_icu', select: 'oldest,newest_exclusive,known_at',
    oldest: 'lte.' + new Date(Date.parse(through) - 340 * dayMs).toISOString().slice(0, 10),
    newest_exclusive: 'gte.' + new Date(Date.parse(through) - 7 * dayMs).toISOString().slice(0, 10),
    known_at: 'gte.' + new Date(now - 7 * dayMs).toISOString(), limit: '1',
  });
  const [annual] = await db.data<{ oldest: string }[]>('coverage_manifest?' + query);
  const from = annual ? new Date(Date.parse(through) - 13 * dayMs).toISOString().slice(0, 10) : historyStart(through);
  const toExclusive = new Date(Date.parse(through) + dayMs).toISOString().slice(0, 10);
  let result;
  try {
    result = await importIntervals(db, client, { from, toExclusive });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'SYNC_BUSY') {
      return { state: 'deferred', lastSyncAt: account?.last_sync_at ?? null };
    }
    throw error;
  }
  return { state: 'refreshed', lastSyncAt: new Date().toISOString(), result };
}

type DetailCache = { activity_version: number; fetched_at: string; payload: ActivityDetail };
export async function readIntervalsDetail(db: Supabase, client: IntervalsClient | null, id: unknown) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new ApiError(400, 'INVALID_ACTIVITY', 'Choose an imported workout.');
  const query = new URLSearchParams({
    user_id: 'eq.' + db.owner, id: 'eq.' + id,
    select: 'id,local_date,version,activity_sources!inner(source_id,stream_types)',
    'activity_sources.provider': 'eq.intervals_icu', 'activity_sources.provider_deleted_at': 'is.null',
  });
  const [activity] = await db.data<IntervalActivityRow[]>('activities?' + query);
  if (!activity?.activity_sources.length) throw new ApiError(404, 'ACTIVITY_UNAVAILABLE', 'This imported workout is unavailable.');
  const cacheQuery = new URLSearchParams({ user_id: 'eq.' + db.owner, activity_id: 'eq.' + id,
    select: 'activity_version,fetched_at,payload' });
  const [cached] = await db.internalData<DetailCache[]>('intervals_activity_details', cacheQuery);
  const ttl = cached?.payload.streams.length || cached?.payload.intervals.length ? 7 * dayMs : 15 * 60_000;
  if (cached?.payload.formatVersion === activityDetailFormatVersion && cached.activity_version === activity.version && Date.now() - Date.parse(cached.fetched_at) < ttl) {
    return { activityId: id, detail: cached.payload };
  }
  try {
    if (!client) throw new ApiError(503, 'INTERVALS_NOT_CONFIGURED', 'Connect Intervals.icu to load additional workout data.');
    const detail = await client.getActivityDetail(activity.activity_sources[0].source_id);
    // Existing rows are updated conditionally so a slow response cannot overwrite a newer activity version.
    await db.rpc('forth_cache_intervals_detail', { p_activity_id: id, p_version: activity.version, p_payload: detail }).catch(() => {});
    return { activityId: id, detail };
  } catch (error) {
    if (cached?.activity_version === activity.version && !(error instanceof IntervalsError && [401, 403, 404].includes(error.upstreamStatus ?? 0))) {
      return { activityId: id, detail: cached.payload, stale: true };
    }
    throw error;
  }
}

export async function warmRecentIntervalsDetail(db: Supabase, client: IntervalsClient, today: string) {
  const query = new URLSearchParams({
    user_id: 'eq.' + db.owner, local_date: 'gte.' + new Date(Date.parse(today) - dayMs).toISOString().slice(0, 10),
    'activity_sources.provider': 'eq.intervals_icu', 'activity_sources.provider_deleted_at': 'is.null',
    'activity_sources.stream_types': 'neq.{}', select: 'id,activity_sources!inner(source_id)',
    dedupe_status: 'eq.distinct', order: 'started_at.desc.nullslast,id.asc', limit: '1',
  });
  const [recent] = await db.data<{ id: string }[]>('activities?' + query);
  if (recent) await readIntervalsDetail(db, client, recent.id);
}
