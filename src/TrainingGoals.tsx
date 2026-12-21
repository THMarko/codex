import { useEffect, useRef, useState, type FormEvent } from 'react';
import { goalPrefix as prefix, goalSports, isPriority, priorities, readGoal, readGoals, type Goal } from './trainingGoalsData';

export default function TrainingGoals() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [draft, setDraft] = useState<Goal | null>(null);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  function refresh() {
    try {
      const goals = readGoals();
      goals.sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || a.name.localeCompare(b.name));
      setGoals(goals);
      setLoadError('');
    } catch { setLoadError('Could not read your sport goals on this device.'); }
  }

  useEffect(() => {
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(prefix)) refresh();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (draft && !dialog.current?.open) dialog.current?.showModal();
  }, [draft]);

  function open(goal: Goal) {
    setNotice('');
    setFormError('');
    setDraft(goal);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get('name') ?? '').trim();
    const sport = String(fields.get('sport') ?? '');
    const priority = fields.get('priority');
    if (!name || name.length > 100 || !goalSports.includes(sport) || !isPriority(priority)) {
      setFormError('Enter a name and choose a sport and priority.');
      return;
    }
    try {
      if (draft.id) {
        const current = readGoal(draft.id);
        if (!current || current.name !== draft.name || current.sport !== draft.sport || current.priority !== draft.priority) {
          refresh();
          setFormError('This goal changed elsewhere. Reopen it to edit the latest version.');
          return;
        }
      }
      localStorage.setItem(draft.id || prefix + crypto.randomUUID(), JSON.stringify({ name, sport, priority }));
      window.dispatchEvent(new Event('forth-training-goals-changed'));
      refresh();
      dialog.current?.close();
      setNotice(draft.id ? 'Sport goal updated.' : 'Sport goal added.');
    } catch { setFormError('Could not save this goal on this device.'); }
  }

  return <section className="card training-goals" aria-labelledby="training-goals-title">
    <div className="tile-heading">
      <h2 id="training-goals-title">Sport goals</h2>
      <button type="button" className="goal-add" aria-haspopup="dialog"
        onClick={() => open({ id: '', name: '', sport: goalSports[0], priority: 'Medium' })}>+ Add goal</button>
    </div>
    {loadError ? <p role="alert">{loadError}</p> : goals.length ? <ul className="goal-list">
      {goals.map(goal => <li key={goal.id} className="goal-item">
        <strong>{goal.name}</strong>
        <span className="goal-priority" data-priority={goal.priority}>{goal.priority} priority</span>
        <span className="goal-sport">{goal.sport}</span>
        <button type="button" className="goal-edit" aria-haspopup="dialog" aria-label={'Edit ' + goal.name} onClick={() => open(goal)}>Edit</button>
      </li>)}
    </ul> : <p className="empty">Add a sport goal to set your training priorities.</p>}
    <p className="status" role="status">{notice}</p>
    <dialog ref={dialog} className="weight-dialog" aria-labelledby="goal-editor-title" onClose={() => setDraft(null)}>
      <h2 id="goal-editor-title">{draft?.id ? 'Edit sport goal' : 'Add sport goal'}</h2>
      {draft && <form onSubmit={save}>
        <label>Goal name<input name="name" autoFocus required maxLength={100} defaultValue={draft.name} /></label>
        <label>Sport<select name="sport" defaultValue={draft.sport}>
          {goalSports.map(sport => <option key={sport}>{sport}</option>)}
        </select></label>
        <label>Priority<select name="priority" defaultValue={draft.priority}>
          {priorities.map(priority => <option key={priority}>{priority}</option>)}
        </select></label>
        {formError && <p role="alert">{formError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary">Save goal</button>
        </div>
      </form>}
    </dialog>
  </section>;
}
