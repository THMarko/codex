import { useState, type FormEvent } from 'react';
import { gymEquipment, readStrengthWorkspace, saveGymProfile, saveGymSettings, useStrengthWorkspace,
  type GymEquipment, type GymProfile } from './strengthWorkspace';
import './strength-workspace.css';

type EquipmentRow = GymEquipment & { key: string };
const newRow = () => ({ key: crypto.randomUUID(), type: '', label: '' });

function GymEditor({ gym, close, done }: { gym: GymProfile; close: () => void; done: () => void }) {
  const [rows, setRows] = useState<EquipmentRow[]>(() => gym.equipment.map(item => ({ ...item, key: crypto.randomUUID() })));
  const [error, setError] = useState('');
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const current = gym.id && readStrengthWorkspace().gyms.find(item => item.id === gym.id);
    if (gym.id && JSON.stringify(current) !== JSON.stringify(gym)) {
      setError('This gym changed elsewhere. Close and reopen it to edit the latest version.');
      return;
    }
    try {
      saveGymProfile(gym.id || crypto.randomUUID(), {
        name: form.get('name'), complete: form.has('complete'), archived: form.has('archived'),
        equipment: rows.map(row => Object.fromEntries(['type', 'label', 'minKg', 'maxKg', 'stepKg']
          .map(field => [field, form.get(`${row.key}-${field}`)]))),
      });
      done();
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not save this gym.'); }
  }

  return <form className="strength-editor" aria-label={gym.id ? 'Edit gym' : 'Add gym'} onSubmit={save}>
    <label>Gym name<input name="name" required maxLength={80} defaultValue={gym.name} /></label>
    <label className="strength-check"><input name="complete" type="checkbox" defaultChecked={gym.complete} />Equipment list is complete</label>
    <div className="gym-equipment-list">
      {rows.map((item, index) => <fieldset key={item.key} className="gym-equipment">
        <legend>Equipment {index + 1}</legend>
        <div className="strength-editor-grid">
          <label>Equipment type<select name={`${item.key}-type`} required defaultValue={item.type}>
            <option value="" disabled>Choose a type</option>
            {gymEquipment.map(type => <option key={type}>{type}</option>)}
          </select></label>
          <label>Name (optional)<input name={`${item.key}-label`} maxLength={80} defaultValue={item.label} /></label>
          {([['minKg', 'Minimum kg', 0], ['maxKg', 'Maximum kg', 0], ['stepKg', 'Weight increment kg', 0.01]] as const)
            .map(([field, title, min]) => <label key={field}>{title}<input name={`${item.key}-${field}`} type="number"
              min={min} max={2000} step="0.01" inputMode="decimal" defaultValue={item[field]} /></label>)}
        </div>
        <button type="button" className="goal-add" onClick={() => setRows(items => items.filter(row => row.key !== item.key))}>
          Remove equipment {index + 1}
        </button>
      </fieldset>)}
    </div>
    <button type="button" className="goal-add" disabled={rows.length >= 50} onClick={() => setRows(items => [...items, newRow()])}>Add equipment</button>
    {gym.id && <label className="strength-check"><input name="archived" type="checkbox" defaultChecked={gym.archived} />Archived</label>}
    {error && <p role="alert">{error}</p>}
    <div className="strength-actions">
      <button type="submit" className="goal-add">Save gym</button>
      <button type="button" className="goal-add" onClick={close}>Cancel</button>
    </div>
  </form>;
}

export default function GymProfiles() {
  const { gyms, settings, currentGym } = useStrengthWorkspace();
  const [draft, setDraft] = useState<GymProfile | null>(null);
  const [feedback, setFeedback] = useState('');
  function select(enabled: boolean, current: string) {
    try { saveGymSettings({ enabled, current }); setFeedback('Gym preferences saved.'); }
    catch { setFeedback('Could not save gym preferences.'); }
  }
  return <section className="gym-profiles" aria-labelledby="gym-profiles-title">
    <h3 id="gym-profiles-title">Gym profiles</h3>
    <label className="strength-check"><input type="checkbox" checked={settings.enabled}
      onChange={event => select(event.target.checked, settings.current)} />Equipment-aware library</label>
    <label className="strength-select">Current gym<select value={currentGym?.id ?? ''}
      onChange={event => select(settings.enabled, event.target.value)}>
      <option value="">No gym selected</option>
      {gyms.filter(gym => !gym.archived).map(gym => <option key={gym.id} value={gym.id}>{gym.name}</option>)}
    </select></label>
    <ul className="gym-profile-list">{gyms.map(gym => <li key={gym.id}>
      <div><strong>{gym.name}</strong><small>{gym.archived ? 'Archived' : `${gym.equipment.length} equipment items · ${gym.complete ? 'Complete list' : 'Equipment may be unknown'}`}</small></div>
      <button type="button" className="goal-add" aria-label={`Edit gym ${gym.name}`} onClick={() => setDraft(gym)}>Edit</button>
    </li>)}</ul>
    {!draft && <button type="button" className="goal-add" onClick={() => setDraft({ id: '', name: '', equipment: [], complete: false, archived: false })}>Add gym</button>}
    {draft && <GymEditor key={draft.id} gym={draft} close={() => setDraft(null)} done={() => { setDraft(null); setFeedback('Gym profile saved.'); }} />}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
