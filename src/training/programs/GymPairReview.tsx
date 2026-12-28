import { useEffect, useState } from 'react';
import { workoutRequest } from '../../account/api';
import { intervalsHistoryChanged } from '../intervalsHistory';

type Candidate = { activityId: string; workoutRevision: number; activityVersion: number; start: string;
  elapsedSeconds: number; averageHeartRate: number | null; differenceSeconds: number };
type Review = { linked: { id: string; started_at: string; elapsed_s: number; avg_hr_bpm: number | null;
  origin: 'automatic' | 'manual'; sourceUnavailable: boolean } | null; candidates: Candidate[] };

function activityTime(start: string, elapsed: number, heartRate: number | null) {
  const date = new Date(start).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return [date, Math.round(elapsed / 60) + ' min', heartRate === null ? null : heartRate + ' bpm average'].filter(Boolean).join(' · ');
}

export function GymPairReview({ sessionId, online, showUnlinked, onChange }: {
  sessionId: string; online: boolean; showUnlinked: boolean; onChange?: () => void;
}) {
  const [review, setReview] = useState<Review>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const load = () => {
      void workoutRequest<Review>('strength/pairing?session=' + sessionId, undefined, controller.signal).then(value => {
        if (!controller.signal.aborted) setReview(value);
      }).catch(() => {
        if (!controller.signal.aborted) setError('Wearable matches could not be loaded.');
      });
    };
    load();
    window.addEventListener(intervalsHistoryChanged, load);
    return () => {
      controller.abort();
      window.removeEventListener(intervalsHistoryChanged, load);
    };
  }, [sessionId, online, attempt]);

  async function save(action: 'link' | 'unlink', activityId: string, candidate?: Candidate) {
    setSaving(true);
    setError('');
    try {
      setReview(await workoutRequest<Review>('strength/pairing', {
        action, sessionId, activityId, workoutRevision: candidate?.workoutRevision, activityVersion: candidate?.activityVersion,
      }));
      window.dispatchEvent(new Event(intervalsHistoryChanged));
      onChange?.();
    } catch {
      setError('The connection could not be updated. Review the available matches and try again.');
      setAttempt(value => value + 1);
    } finally {
      setSaving(false);
    }
  }

  if (!review?.linked && !review?.candidates.length && !showUnlinked) return null;
  return <section aria-label="Wearable activity">
    <h3>Wearable activity</h3>
    {review?.linked ? <>
      <p>Linked from Intervals.icu{review.linked.origin === 'automatic' ? ' automatically' : ''}</p>
      {review.linked.sourceUnavailable && <p>Intervals.icu no longer reports this activity. Review the saved recording before unlinking.</p>}
      <p>{activityTime(review.linked.started_at, review.linked.elapsed_s, review.linked.avg_hr_bpm)}</p>
      <button className="goal-add" type="button" disabled={!online || saving}
        onClick={() => void save('unlink', review.linked!.id)}>Unlink wearable activity</button>
    </> : review?.candidates.length ? <>
      <p>Choose the wearable recording for this workout.</p>
      <ul className="session-list">{review.candidates.map(candidate => <li key={candidate.activityId}>
        <p>{activityTime(candidate.start, candidate.elapsedSeconds, candidate.averageHeartRate)}</p>
        <button className="goal-add" type="button" disabled={!online || saving}
          onClick={() => void save('link', candidate.activityId, candidate)}>Link this activity</button>
      </li>)}</ul>
    </> : !error && <p>{online ? review ? 'No matching recording found.' : 'Checking wearable recordings…' : 'Reconnect to check wearable recordings.'}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
