import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import type { RotationReview as Proposal } from '../../../packages/engine-core/src/strengthRotation';
import { getSyncStatus, subscribeSyncStatus } from '../../sync/storage';
import { saveGymModeSettings, useGymModeSettings } from './GymModeSettings';
import { applyRotationReview, fetchRotationReview } from './programApi';

export function RotationReview({ owner, rotation, mobile, today, evidenceVersion, onRotation, live }: {
  owner: string; rotation: StrengthRotation; mobile: boolean; today: string; evidenceVersion?: string;
  onRotation: (rotation: StrengthRotation) => void; live: boolean;
}) {
  const preferences = useGymModeSettings();
  const { flexibleRotation, autoRotation } = preferences;
  const sync = useSyncExternalStore(subscribeSyncStatus, getSyncStatus);
  const [review, setReview] = useState<Proposal | null>(null);
  const [next, setNext] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const automatic = useRef('');
  const skipKey = `${today}/${rotation.selectionRevision}`;
  useEffect(() => () => pending.current?.abort(), [owner]);
  useEffect(() => {
    setReview(null);
    if (!live || !flexibleRotation || sync !== 'Synced') return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void fetchRotationReview(owner, signal).then(proposal => {
      if (!controller.signal.aborted && proposal?.baseSelection === rotation.selectionRevision) setReview(proposal);
    }).catch(() => { if (!controller.signal.aborted) setNotice('FORTH could not check the latest workout against the rotation.'); });
    return () => controller.abort();
  }, [owner, rotation.selectionRevision, evidenceVersion, flexibleRotation, sync, reload, live]);

  useEffect(() => {
    if (!live || !autoRotation || !flexibleRotation || !review || review.decision !== 'AUTO' || sync !== 'Synced') return;
    const key = review.workoutId + '/' + review.baseSelection + '/' + review.workoutRevision;
    if (automatic.current === key || pending.current) return;
    automatic.current = key;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void applyRotationReview(owner, { ...review, action: 'auto' }, signal).then(updated => {
      if (!controller.signal.aborted) {
        onRotation(updated);
        setNotice('Rotation advanced after your logged workout matched the next day.');
      }
    }).catch(() => { if (!controller.signal.aborted) setNotice('Automatic advance needs a fresh review. You can confirm the suggestion here.'); });
    return () => controller.abort();
  }, [autoRotation, flexibleRotation, review, sync, owner, onRotation, live]);

  async function confirm(day: string, proposal?: Proposal) {
    if (pending.current || !day) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice('');
    try {
      onRotation(await applyRotationReview(owner, { baseSelection: rotation.selectionRevision, nextDayId: day,
        action: proposal ? 'review' : 'manual', ...(proposal ? { workoutId: proposal.workoutId, workoutRevision: proposal.workoutRevision } : {}) },
      AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])));
      setNext('');
      setNotice('Next strength workout updated.');
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : 'The rotation could not be changed.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) { setBusy(false); setReload(value => value + 1); }
    }
  }

  const days = rotation.program.draft.days;
  const proposal = live && flexibleRotation && review?.baseSelection === rotation.selectionRevision ? review : null;
  const selected = days.find(day => day.id === next && day.id.toLowerCase() !== rotation.nextDayId);
  return <div className="program-panel">
    <div className="strength-actions">
      {preferences.skippedRotation === skipKey ? <p>Skipped today. This workout stays next.</p>
        : <button type="button" className="goal-add" onClick={() => {
          try { saveGymModeSettings({ skippedRotation: skipKey }); } catch { setNotice('This device could not save your skip.'); }
        }}>Skip today</button>}
    </div>
    {proposal && <details className="gym-set-options" open>
      <summary>Review rotation change</summary>
      <p>Your completed workout matched {proposal.matchedDay} · {proposal.matchedExercises.join(', ')}.</p>
      <p>Next workout · {proposal.currentDay} → {proposal.nextDay}</p>
      <button type="button" className="goal-add" disabled={busy} onClick={() => void confirm(proposal.nextDayId, proposal)}>Confirm rotation change</button>
    </details>}
    {live && !mobile && days.length > 1 && <details className="gym-set-options">
      <summary>Choose next workout</summary>
      <label>Next rotation day<select value={selected?.id ?? ''} onChange={event => setNext(event.currentTarget.value)}>
        <option value="">Choose a day</option>{days.filter(day => day.id.toLowerCase() !== rotation.nextDayId)
          .map(day => <option key={day.id} value={day.id}>{day.name}</option>)}</select></label>
      <button type="button" className="goal-add" disabled={!selected || busy} onClick={() => selected && void confirm(selected.id)}>Confirm next workout</button>
    </details>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
