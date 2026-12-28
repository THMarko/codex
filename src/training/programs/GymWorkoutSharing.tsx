import { useEffect, useState } from 'react';
import type { GroupDashboard, SharedGymSummary, TogetherGroup } from '../../../packages/user-sync/src/together';
import { request, workoutRequest } from '../../account/api';

async function shares(owner: string, groupId: string, signal: AbortSignal, change?: { sessionId: string; share: boolean }) {
  const response = await request('/api/together/workouts?group=' + encodeURIComponent(groupId), {
    signal, headers: { 'X-Forth-User': owner }, method: change ? 'POST' : 'GET',
    body: change ? JSON.stringify({ groupId, ...change }) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(result?.summaries)) throw new Error(result?.error?.message || 'Workout summaries are unavailable.');
  return result.summaries as SharedGymSummary[];
}

export function ShareGymWorkout({ owner, sessionId }: { owner: string; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<TogetherGroup[] | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const lifetime = new AbortController();
    void workoutRequest<GroupDashboard>('together', undefined,
      AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)])).then(data => {
      if (!lifetime.signal.aborted) setGroups(data.groups);
    }).catch(() => { if (!lifetime.signal.aborted) setError('The group list is unavailable.'); });
    return () => lifetime.abort();
  }, [open]);
  const groupId = selected || groups?.[0]?.id;
  async function update(share: boolean) {
    if (!groupId || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await shares(owner, groupId, AbortSignal.timeout(15000), { sessionId, share });
      setNotice(share ? 'Summary shared with this group.' : 'Summary unshared.');
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not update sharing.'); }
    finally { setBusy(false); }
  }
  return <details onToggle={event => { if (event.currentTarget === event.target) setOpen(event.currentTarget.open); }}>
    <summary>Share to Together</summary>
    {open && <>
      {groups === null && !error && <p role="status">Loading your groups…</p>}
      {groups?.length === 0 && <p>Join a Together group to share a summary.</p>}
      {groups && groups.length > 0 && <>
        <p>Group members can see the workout date, duration and set count.</p>
        <label>Group<select value={groupId} disabled={busy} onChange={event => setSelected(event.currentTarget.value)}>
          {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select></label>
        <div className="strength-actions">
          <button className="goal-add" type="button" disabled={busy} onClick={() => void update(true)}>Share summary</button>
          <button className="goal-add" type="button" disabled={busy} onClick={() => void update(false)}>Unshare summary</button>
        </div>
      </>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </>}
  </details>;
}

export function SharedGymWorkouts({ owner, groupId }: { owner: string; groupId: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SharedGymSummary[] | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => {
    if (!open) return;
    const lifetime = new AbortController();
    function refresh() {
      void shares(owner, groupId, AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)])).then(result => {
        if (!lifetime.signal.aborted) { setItems(result); setError(''); }
      }).catch(problem => {
        if (!lifetime.signal.aborted) setError(problem instanceof Error ? problem.message : 'Workout summaries are unavailable.');
      });
    }
    refresh();
    window.addEventListener('focus', refresh, { signal: lifetime.signal });
    return () => lifetime.abort();
  }, [open, owner, groupId]);
  return <details onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary>Shared workouts</summary>
    {open && (error ? <p role="alert">{error}</p> : !items ? <p role="status">Loading shared workouts…</p> :
      items.length ? <ul>{items.map((item, index) => <li key={index}>
        {item.mine ? 'Your workout' : 'Member workout'} · {item.day} · {item.minutes} min · {item.sets} sets
        {item.mine && item.sessionId && <button type="button" className="goal-add" disabled={working} onClick={() => {
          if (!item.sessionId || working) return;
          setWorking(true);
          void shares(owner, groupId, AbortSignal.timeout(15000), { sessionId: item.sessionId, share: false })
            .then(setItems).catch(problem => setError(problem instanceof Error ? problem.message : 'Could not unshare the workout.'))
            .finally(() => setWorking(false));
        }}>Unshare workout</button>}
      </li>)}</ul> : <p>No workout summaries have been shared.</p>)}
  </details>;
}
