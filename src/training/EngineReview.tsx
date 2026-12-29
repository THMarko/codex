import { useEffect, useState } from 'react';
import type { readEngineReview } from '../../apps/backend/src/engineReview';
import { workoutRequest } from '../account/api';
import { intervalsHistoryChanged } from './intervalsHistory';

type Review = Awaited<ReturnType<typeof readEngineReview>>;
export default function EngineReview({ revision, changed, online, strengthRevision, readOnly = false }: { revision?: string | null; strengthRevision?: string; changed: () => Promise<void>; online: boolean; readOnly?: boolean }) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    setError('');
    if (!online) return;
    let controller: AbortController | undefined;
    function load() {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      void workoutRequest<Review>('plans/review', undefined, current.signal).then(value => {
        if (!current.signal.aborted) { setReview(value); setError(''); }
      }).catch(() => {
        if (!current.signal.aborted) setError('Engine review could not be refreshed.');
      });
    }
    load();
    window.addEventListener(intervalsHistoryChanged,load);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60_000);
    return () => { controller?.abort(); window.removeEventListener(intervalsHistoryChanged,load); clearInterval(timer); };
  }, [revision, refresh, online, strengthRevision]);
  async function submit(path: string, payload: object) {
    if (busy || !online) return;
    setBusy(true);
    setError('');
    try {
      await workoutRequest(path,{...payload,mutationId:crypto.randomUUID()});
      await changed();
      setRefresh(n=>n+1);
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not change this plan.'); }
    finally { setBusy(false); }
  }
  if (!review) return error ? <p role="alert">{error}</p> : null;
  const proposals=review.proposals.filter(p=>!hidden.includes(p.revisionId+p.sessionId));
  return <section className="card engine-review" aria-labelledby="engine-review-title">
    <h2 id="engine-review-title">FORTH Engine</h2>
    <p>{review.revisionId ? 'Approved training block' : 'Planning baseline'}</p>
    <dl className="workout-totals">
      {review.planned > 0 && <div><dt>Next 7 days</dt><dd>{review.planned} planned</dd>
        {review.plannedMinutes && <small>{review.plannedMinutes.join('–')} min</small>}</div>}
      {review.recent > 0 && <div><dt>Past 7 days</dt><dd>{review.recent} logged</dd>
        {review.movingCount > 0 && <small>{Math.round(review.movingSeconds / 60)} min recorded across {review.movingCount} workouts</small>}</div>}
      {review.strengthLogged > 0 && <div><dt>Strength this week</dt><dd>{review.strengthLogged} logged</dd></div>}
      {review.consistency?.value != null && <div><dt>Planned training consistency</dt><dd>{Math.round(review.consistency.value)}%</dd></div>}
      {review.matches + review.skipped > 0 && <div><dt>Approved block</dt><dd>{review.matches} matched, {review.skipped} skipped</dd></div>}
    </dl>
    {review.restricted && <p role="status">A training restriction is active. Review your plan before making changes.</p>}
    {proposals.length > 0 && <details open className="disclosure">
      <summary>Recommendations ({proposals.length})</summary>
      <ul>{proposals.map(p=><li key={p.sessionId}>
        <strong>{p.title} · {p.day}</strong>
        <p>{p.reason}</p>
        <p>{p.target ? 'Moving to ' + p.target + ' keeps the same workout on an available day.'
          : 'No nearby available day passed the scheduling checks. Review the Calendar.'}</p>
        <small>Based on current commitments. {review.wellnessDays} recent days have wellness observations.</small>
        {!readOnly && <div className="habit-actions">
          <button type="button" disabled={busy || !online} onClick={()=>setHidden(current=>[...current,p.revisionId+p.sessionId])}>Keep plan</button>
          {p.target && <button type="button" className="primary" disabled={busy}
            onClick={()=>void submit('plans/review',p)}>Approve move</button>}
        </div>}
      </li>)}</ul>
    </details>}
    {review.decisions.length > 0 && <details className="disclosure">
      <summary>Engine History</summary>
      <ul className="plan-workouts">{review.decisions.map(decision=>{
        const {before,after,reason}=decision.diff;
        if (!after) return null;
        const reversible=decision.revision_id===review.revisionId && !!before && before.status==='scheduled';
        return <li key={decision.id}>
          <strong>{after.title}</strong> <time dateTime={decision.known_at}>{new Date(decision.known_at).toLocaleString()}</time>
          <p>{before ? before.day+' · '+before.status+' → ' : ''}{after.day} · {after.status}</p>
          <small>{reason} · User approved{review.exportEnabled ? ' · See Settings for calendar sync' : ''}</small>
          {!readOnly && reversible && <button type="button" disabled={busy} onClick={()=>{
            if(window.confirm('Recheck and restore the previous workout?')) void submit('plans/reverse',{decisionId:decision.id});
          }}>Reverse decision</button>}
        </li>;
      })}</ul>
    </details>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

