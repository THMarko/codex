import { useEffect, useRef, useState } from 'react';
import type { LeagueBoard, LeaguePeriod } from '../../../packages/user-sync/src/togetherPrograms';
import { togetherResource } from './togetherApi';

export function GrowthLeague({ owner, groupId, online }: { owner: string; groupId: string; online: boolean }) {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<LeaguePeriod>('week');
  const [previous, setPrevious] = useState(false);
  const [board, setBoard] = useState<LeagueBoard>();
  const [form, setForm] = useState({ name: '', weekly: 3, goal: 5 });
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const loadEpoch = useRef(0);
  const editing = useRef(false);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!open || !online) { setBoard(undefined); return; }
    const controller = new AbortController();
    async function load() {
      if (pending.current) return;
      const epoch = ++loadEpoch.current;
      try {
        const result = await togetherResource<LeagueBoard>(owner, 'league',
          new URLSearchParams({ group: groupId, period, previous: String(previous) }),
          AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]));
        if (!controller.signal.aborted && epoch === loadEpoch.current) {
          setBoard(result);
          setError('');
          if (!editing.current && result.preferences) setForm(result.preferences);
        }
      } catch (problem) {
        if (!controller.signal.aborted && epoch === loadEpoch.current) setError(problem instanceof Error ? problem.message : 'Could not load the Growth League.');
      }
    }
    setBoard(undefined);
    void load();
    window.addEventListener('focus', load, { signal: controller.signal });
    const timer = window.setInterval(load, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [owner, groupId, online, open, period, previous, attempt]);

  async function save(enabled: boolean) {
    if (pending.current || !online || (enabled && !board?.preferences && !consent)) return;
    const controller = new AbortController();
    pending.current = controller;
    loadEpoch.current++;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await togetherResource(owner, 'league', new URLSearchParams(), AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        { groupId, enabled, ...(enabled ? form : {}) });
      if (!controller.signal.aborted) {
        editing.current = false;
        setConsent(false);
        setNotice(enabled ? 'Commitment saved for the next scoring period.' : 'League participation withdrawn.');
        if (!enabled) setBoard(value => value && { ...value, preferences: null, entries: value.entries.filter(entry => !entry.mine) });
        setAttempt(value => value + 1);
      }
    } catch (problem) { if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Could not save participation.'); }
    finally { pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  }

  return <details className="together-panel" onToggle={event => { if (event.currentTarget === event.target) setOpen(event.currentTarget.open); }}>
    <summary>Growth League</summary>
    {open && (!online ? <p>Reconnect to open the Growth League.</p> : <>
      <div className="together-form">
        <label>League period<select value={period} onChange={event => setPeriod(event.currentTarget.value as LeaguePeriod)}>
          <option value="week">Weekly</option><option value="month">Monthly</option>
        </select></label>
        <label className="gym-exercise-complete"><input type="checkbox" checked={previous} onChange={event => setPrevious(event.currentTarget.checked)} />
          Previous period</label>
      </div>
      {!board && !error && <p role="status">Checking league results…</p>}
      {board && <>
        <p>{board.starts} to {board.endsBefore} (exclusive) · UTC{board.ongoing ? ' · In progress' : ''}</p>
        {board.entries.length === 0 ? <p>No group members are sharing league results.</p> : <ol className="league-entries">
          {board.entries.map(item => <li key={item.id}>
            <div className="league-entry"><strong>{item.rank === null ? '' : item.rank + '. '}{item.name}{item.mine ? ' · You' : ''}</strong>
              <span>{item.score === undefined ? item.status : item.score.toLocaleString() + ' points'}</span></div>
            {item.components && <dl className="league-components">
              <div><dt>Strength</dt><dd>{item.components.strength}%</dd></div>
              <div><dt>Consistency</dt><dd>{item.components.consistency}%</dd></div>
              <div><dt>Rep capacity</dt><dd>{item.components.capacity}%</dd></div>
              <div><dt>Personal goal</dt><dd>{item.components.goal}%</dd></div>
            </dl>}
          </li>)}
        </ol>}
        <form className="together-form" onChange={() => { editing.current = true; }} onSubmit={event => { event.preventDefault(); void save(true); }}>
          <label>League display name<input value={form.name} required maxLength={40} onChange={event => setForm({ ...form, name: event.currentTarget.value })} /></label>
          <label>Planned strength workouts per week<input type="number" min="1" max="5" required value={form.weekly}
            onChange={event => setForm({ ...form, weekly: Number(event.currentTarget.value) })} /></label>
          <label>Personal progress goal (%)<input type="number" min="1" max="20" required value={form.goal}
            onChange={event => setForm({ ...form, goal: Number(event.currentTarget.value) })} /></label>
          <p>Scores use repeated working sets of 4–10 reps on the same logged barbell setup. Your baseline comes from before the period, and workouts beyond your commitment do not earn extra credit.</p>
          {!board.preferences && <label className="gym-exercise-complete"><input type="checkbox" checked={consent}
            onChange={event => setConsent(event.currentTarget.checked)} />Share my league name and score with this group</label>}
          <div className="strength-actions">
            <button className="goal-add" type="submit" disabled={busy || (!board.preferences && !consent)}>
              {board.preferences ? 'Save next commitment' : 'Join Growth League'}
            </button>
            {board.preferences && <button className="goal-add" type="button" disabled={busy} onClick={() => void save(false)}>Withdraw from League</button>}
          </div>
        </form>
      </>}
      {error && <p role="alert">{error} <button type="button" className="goal-add" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
      {notice && <p role="status">{notice}</p>}
    </>)}
  </details>;
}
