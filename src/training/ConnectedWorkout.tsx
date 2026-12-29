import { SegmentList } from './CloudTrainingPlan';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import WorkoutAnalysis from './WorkoutAnalysis';
import WorkoutFeedback from './WorkoutFeedback';
import type { ImportedWorkout } from '../../apps/backend/src/intervals';
import type { Workout } from '../../packages/engine-core/src/workouts';
import type { ActivityDetail } from '../../packages/intervals/src/detail';
import { AccountError, workoutRequest } from '../account/api';
import type { ActivePlan } from './activePlan';

type MatchReview = {
  current: { activity_id: string; source: string } | null;
  candidates: { id: string; day: string; distanceM: number | null; movingS: number | null; startedAt: string | null }[];
  ambiguous: boolean;
};

export function ImportedActivityData({ activity, history, planned }: { activity: ImportedWorkout; history: readonly ImportedWorkout[]; planned?: Workout }) {
  const activityId = activity.id;
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!navigator.onLine) return;
    const controller = new AbortController();
    void workoutRequest<{ detail: ActivityDetail }>('intervals/detail', { id: activityId }, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetail(result.detail);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Detailed data could not be loaded.');
    });
    return () => controller.abort();
  }, [activityId]);
  return <>
    {error && <p role="status">{error}</p>}
    <WorkoutAnalysis key={detail ? 'streams' : 'summary'} detail={detail ?? { streams: [], intervals: [] }} activity={activity} history={history} planned={planned} />
    <WorkoutFeedback id={activityId} />
  </>;
}

export function ConnectedPlanSession({ session, revisionId, today, changed, blocked, compact = false, locked = false, provider = true, online }: {
  session: ActivePlan['sessions'][number]; revisionId: string; today: string; changed: () => void;
  blocked: (day: string) => boolean; compact?: boolean; locked?: boolean; provider?: boolean; online: boolean;
}) {
  const [review, setReview] = useState<MatchReview | null>(null);
  const [activityId, setActivityId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<{ key: string; id: string } | null>(null);
  const canReview = provider && session.status !== 'skipped' && session.day <= today;
  const editable = !locked && session.day >= today && !session.linkedActivityId;
  const canEdit = editable && online;
  useEffect(() => {
    if (!canReview || !online) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ revision: revisionId, session: session.id });
    void workoutRequest<MatchReview>('intervals/matches?' + params, undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setReview(result);
        setActivityId(result.current?.activity_id ?? '');
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('Workout matches could not be loaded.');
    });
    return () => controller.abort();
  }, [canReview, online, revisionId, session.id]);
  async function run(task: () => Promise<unknown>) {
    if (pending || !online) return;
    setPending(true);
    setError('');
    try { await task(); changed(); }
    catch (problem) { setError(problem instanceof AccountError ? problem.message : 'The change could not be saved.'); }
    finally { setPending(false); }
  }
  function saveMatch(assigned: string | null) {
    void run(() => workoutRequest('intervals/matches', {
      revisionId, sessionId: session.id, activityId: assigned, currentActivityId: review?.current?.activity_id ?? null,
    }));
  }
  function updateSession(day: string | null, title: string | null, cancel: boolean, skip = false) {
    if (!cancel && day && day !== session.day && blocked(day)) {
      setError('This date has a calendar commitment. Choose a different day.');
      return;
    }
    const key = JSON.stringify([day, title, cancel, skip]);
    if (mutationId.current?.key !== key) mutationId.current = { key, id: crypto.randomUUID() };
    void run(() => workoutRequest('plans/session', {
      revisionId, sessionId: session.id, day, title, cancel, ...(skip ? { skip } : {}), mutationId: mutationId.current!.id,
    }));
  }
  function saveWorkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    updateSession(String(form.get('day')), String(form.get('title')).trim(), false);
  }
  return <>
    {session.workout && <dl className="imported-detail-summary">
      {session.workout.durationRangeS && <div><dt>Planned duration</dt>
        <dd>{session.workout.durationRangeS.map(seconds => Math.round(seconds / 60)).join('–')} min</dd></div>}
      <div><dt>Planned steps</dt><dd>{session.workout.steps.length}</dd></div>
    </dl>}
    {session.workout?.steps.length ? <details className="disclosure">
      <summary>Planned segments</summary><SegmentList steps={session.workout.steps} />
    </details> : null}
    {editable && !online && <p>Reconnect to change the approved plan.</p>}
    {canEdit && session.status === 'skipped' && <button type="button" className="account-action" disabled={pending}
      onClick={() => updateSession(session.day, session.title || session.sport, false)}>Restore workout</button>}
    {canEdit && session.status !== 'skipped' && <details>
      <summary>{compact ? 'Move or skip workout' : 'Edit approved workout'}</summary>
      <form className="habit-form" onSubmit={saveWorkout}>
        {compact ? <input type="hidden" name="title" value={session.title || session.sport} /> :
          <label>Workout title<input name="title" defaultValue={session.title} maxLength={200} required disabled={pending} /></label>}
        <label>Workout date<input name="day" type="date" min={today} defaultValue={session.day} required disabled={pending} /></label>
        <div className="habit-actions">
          <button type="submit" className="primary" disabled={pending}>{compact ? 'Move workout' : 'Approve change'}</button>
          {!compact && <button type="button" disabled={pending} onClick={() => {
            if (window.confirm('Cancel this approved workout?')) updateSession(null, null, true);
          }}>Cancel workout</button>}
          <button type="button" disabled={pending} onClick={() => {
            if (window.confirm('Skip this approved workout?')) updateSession(null, null, true, true);
          }}>Skip workout</button>
        </div>
      </form>
    </details>}
    {online && review && (review.current || review.candidates.length > 0) && <details>
      <summary>{review.ambiguous ? 'Review workout match' : review.current ? 'Matched workout' : 'Match completed workout'}</summary>
      {review.current && <p>{review.current.source === 'manual' ? 'Confirmed match' : 'Automatically matched'}</p>}
      <form className="habit-form" onSubmit={event => { event.preventDefault(); if (activityId) saveMatch(activityId); }}>
        <label>Completed workout<select value={activityId} onChange={event => setActivityId(event.target.value)} disabled={pending}>
          <option value="">Select a workout</option>
          {review.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>
            {candidate.day}{candidate.startedAt ? ' · ' + new Date(candidate.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
            {candidate.distanceM === null ? '' : ' · ' + (candidate.distanceM / 1000).toFixed(2) + ' km'}
            {candidate.movingS === null ? '' : ' · ' + Math.round(candidate.movingS / 60) + ' min'}
          </option>)}
        </select></label>
        <div className="habit-actions">
          <button type="submit" disabled={!activityId || pending}>Save match</button>
          {review.current && <button type="button" onClick={() => saveMatch(null)} disabled={pending}>Unlink</button>}
        </div>
      </form>
    </details>}
    {error && <p role="alert">{error}</p>}
  </>;
}
