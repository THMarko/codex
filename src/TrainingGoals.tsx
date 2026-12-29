import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GlassDialog, closeGlassDialog, openGlassDialog } from './ui/Glass';
import { goalPrefix as prefix, goalFocus, goalSports, isPriority, priorities, readGoal, readGoals, type Goal } from './trainingGoalsData';
import { userStorage, userStorageChanged } from './sync/storage';

export default function TrainingGoals({ counts = {}, readOnly = false }: { counts?: Record<string, number>; readOnly?: boolean }) {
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
    } catch { setLoadError('Could not read your sport goals.'); }
  }

  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, []);
  useEffect(() => {
    if (draft) openGlassDialog(dialog.current);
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
    const eventDate = String(fields.get('eventDate') ?? '');
    const focus = String(fields.get('focus') ?? '');
    if (!name || name.length > 100 || !goalSports.includes(sport) || !isPriority(priority)) {
      setFormError('Enter a name and choose a sport and priority.');
      return;
    }
    try {
      if (draft.id) {
        const current = readGoal(draft.id);
        if (!current || current.name !== draft.name || current.sport !== draft.sport || current.priority !== draft.priority || current.eventDate !== draft.eventDate || current.focus !== draft.focus) {
          refresh();
          setFormError('This goal changed elsewhere. Reopen it to edit the latest version.');
          return;
        }
      }
      userStorage.setItem(draft.id || prefix + crypto.randomUUID(), JSON.stringify({ name, sport, priority, ...(eventDate ? { eventDate } : {}), ...(focus ? { focus } : {}) }));
      refresh();
      void closeGlassDialog(dialog.current);
      setNotice(draft.id ? 'Sport goal updated.' : 'Sport goal added.');
    } catch { setFormError('Could not save this goal.'); }
  }

  return <section id="training-goals" tabIndex={-1} className="card training-goals" aria-labelledby="training-goals-title">
    <div className="tile-heading">
      <h2 id="training-goals-title">Sport goals</h2>
      {!readOnly && <button type="button" className="goal-add" aria-haspopup="dialog"
        onClick={() => open({ id: '', name: '', sport: goalSports[0], priority: 'Medium' })}>+ Add goal</button>}
    </div>
    {loadError ? <p role="alert">{loadError}</p> : goals.length ? <ul className="goal-list">
      {goals.map(goal => <li key={goal.id} className="goal-item">
        <strong>{goal.name}</strong>
        <span className="goal-priority" data-priority={goal.priority}>{goal.priority} priority</span>
        <span className="goal-sport">{goal.sport}{goal.focus ? ' · ' + goalFocus[goal.focus] : ''}
          {goal.eventDate ? ' · ' + goal.eventDate : ''}</span>
        {!!counts[goal.sport] && <small>{counts[goal.sport]} logged in the last 28 days</small>}
        {!readOnly && <button type="button" className="goal-edit" aria-haspopup="dialog" aria-label={'Edit ' + goal.name} onClick={() => open(goal)}>Edit</button>}
      </li>)}
    </ul> : <p className="empty">{readOnly ? 'No sport goals saved.' : 'Add a sport goal to set your training priorities.'}</p>}
    <p className="status" role="status">{notice}</p>
    {!readOnly && <GlassDialog ref={dialog} className="weight-dialog" aria-labelledby="goal-editor-title" onClose={() => setDraft(null)}>
      <h2 id="goal-editor-title">{draft?.id ? 'Edit sport goal' : 'Add sport goal'}</h2>
      {draft && <form onSubmit={save}>
        <label>Goal name<input name="name" autoFocus required maxLength={100} defaultValue={draft.name} /></label>
        <label>Sport<select name="sport" defaultValue={draft.sport}>
          {goalSports.map(sport => <option key={sport}>{sport}</option>)}
        </select></label>
        <label>Priority<select name="priority" defaultValue={draft.priority}>
          {priorities.map(priority => <option key={priority}>{priority}</option>)}
        </select></label>
        <label>Training focus<select name="focus" defaultValue={draft.focus ?? ''}>
          <option value="">Choose if relevant</option>
          {Object.entries(goalFocus).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Event date (optional)<input name="eventDate" type="date" defaultValue={draft.eventDate} /></label>
        {formError && <p role="alert">{formError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => void closeGlassDialog(dialog.current)}>Cancel</button>
          <button type="submit" className="primary">Save goal</button>
        </div>
      </form>}
    </GlassDialog>}
  </section>;
}
