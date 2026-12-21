import { compileIntervalsWorkout, IntervalsClient, IntervalsError, type IntervalsPlannedWorkout } from '../../../packages/intervals/src/index';
import { ApiError, calendarDay, uuid } from './http';
import { Supabase } from './supabase';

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
  if (!calendarDay(from) || !calendarDay(toExclusive) || Date.parse(toExclusive) - Date.parse(from) > 90 * 86_400_000
    || from >= toExclusive) throw new ApiError(400, 'INVALID_RANGE', 'Choose a valid period of at most 90 days.');

  const runId = await db.rpc<string | null>('begin_intervals_sync', { p_oldest: from, p_newest: toExclusive });
  if (!runId) throw new ApiError(429, 'SYNC_BUSY', 'A sync is in progress or recently completed. Try again shortly.', 30);
  try {
    const [activities, wellness] = await Promise.all([client.getActivities({ from, toExclusive }), client.getWellness({ from, toExclusive })]);
    const saved = await db.rpc<{ activities: number; wellness: number }>('complete_intervals_sync', {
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
