import type { IntervalsClient, IntervalsPlannedWorkout } from '../../../packages/intervals/src/index';
import { ApiError, calendarDay, uuid } from './http';
import { integrationError } from './intervals';
import type { Supabase } from './supabase';

type PlanJob = IntervalsPlannedWorkout & {
  key: string; revisionId: string; desiredRevisionId: string; previousDate: string; title: string;
  remoteId: string | null; status: 'scheduled' | 'skipped' | 'cancelled'; lease: string; attempt: number;
};

export async function syncPlannedWorkouts(db: Supabase, client: IntervalsClient, today: string) {
  // Each claim is durable. Subsequent foreground refreshes drain any work left after a timeout.
  const deadline = Date.now() + 18_000;
  for (let index = 0; index < 10 && Date.now() < deadline; index++) {
    const job = await db.rpc<PlanJob | null>('forth_claim_intervals_plan_job', {});
    if (!job) return;
    let remoteId: string | null = job.remoteId;
    let status: 'exported' | 'cancelled' | 'local_only' | 'pending' | 'failed';
    let code: string | null = null;
    let retryAfter: number | undefined;
    const externalId = 'FORTH:' + job.logicalSessionId;
    try {
      if (job.status !== 'scheduled') {
        const from = job.previousDate < job.date ? job.previousDate : job.date;
        const to = job.previousDate > job.date ? job.previousDate : job.date;
        const eventId = remoteId === null ? await client.findEvent(externalId, from, to) : Number(remoteId);
        if (eventId !== null) await client.cancelEvent(eventId, externalId);
        status = 'cancelled';
      } else if (job.date < today) {
        status = 'local_only';
      } else {
        if (remoteId !== null) {
          const current = await client.getEvent(Number(remoteId));
          if (current && current.external_id !== externalId) {
            throw new ApiError(409, 'INTERVALS_EVENT_CONFLICT', 'The linked Intervals.icu event no longer belongs to FORTH.');
          }
        }
        const { records } = await client.upsertWorkouts([job]);
        remoteId = String(records[0].eventId);
        status = 'exported';
      }
    } catch (error) {
      const problem = integrationError(error);
      const terminal = job.attempt >= 8 || ['INTERVALS_EVENT_CONFLICT', 'UNSUPPORTED_WORKOUT'].includes(problem.code)
        || problem.status === 403;
      status = terminal ? 'failed' : 'pending';
      code = problem.code;
      retryAfter = terminal ? undefined : Math.max(problem.retryAfter ?? 0, Math.min(3600, 30 * 2 ** (job.attempt - 1)));
    }
    await db.rpc('forth_finish_intervals_plan_job', {
      p_key: job.key, p_lease: job.lease, p_desired_revision_id: job.desiredRevisionId, p_revision_id: job.revisionId,
      p_session_id: job.logicalSessionId, p_remote_id: remoteId, p_status: status, p_error_code: code,
      p_retry_after: retryAfter ?? null,
    });
    if (status === 'pending') return;
  }
}

export async function changePlanSession(db: Supabase, today: string, data: Record<string, unknown>) {
  const { revisionId, sessionId, mutationId, day, cancel, title, skip } = data;
  if (typeof revisionId !== 'string' || !uuid.test(revisionId) || typeof sessionId !== 'string' || !uuid.test(sessionId)
    || typeof mutationId !== 'string' || !uuid.test(mutationId) || typeof cancel !== 'boolean' || (skip !== undefined && (skip !== true || !cancel))
    || (!cancel && (!calendarDay(day) || day < today || typeof title !== 'string' || !title.trim() || title.length > 200))) {
    throw new ApiError(400, 'INVALID_PLAN_CHANGE', 'Choose a valid workout date and title.');
  }
  const result = await db.rpc<'changed' | 'replayed' | 'conflict' | 'invalid'>('forth_change_plan_session', {
    p_revision_id: revisionId, p_session_id: sessionId, p_mutation_id: mutationId,
    p_day: cancel ? null : day, p_cancel: cancel, p_title: cancel ? (skip === true ? 'skip' : null) : title,
  });
  if (result === 'invalid') throw new ApiError(422, 'INVALID_PLAN_DAY', 'Choose a free day within the approved plan that respects dance and recovery spacing.');
  if (result === 'conflict') throw new ApiError(409, 'PLAN_CHANGED', 'The plan changed. Reopen the workout to review the current version.');
  return { status: result, revisionId: mutationId };
}

export async function calendarSyncStatus(db: Supabase) {
  const query = new URLSearchParams({
    user_id: 'eq.' + db.owner, kind: 'eq.intervals_plan', status: 'in.(pending,running,failed)',
    select: 'status,error_code', order: 'due_at.asc', limit: '28',
  });
  const rows = await db.internalData<{ status: string; error_code: string | null }[]>('outbox_jobs', query);
  return { pending: rows.filter(row => row.status === 'pending' || row.status === 'running').length,
    failed: rows.filter(row => row.status === 'failed').length };
}
