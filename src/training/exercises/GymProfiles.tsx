import { useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { findGymEquipment, gymEquipmentLabel, gymEquipmentType, gymMachines,
  type GymEquipment, type GymProfile } from '../../../packages/user-sync/src/gymProfile';
import { readStrengthWorkspace, saveGymProfile, saveGymSettings, useStrengthWorkspace } from './strengthWorkspace';
import './strength-workspace.css';

type EquipmentRow = GymEquipment & { key: string };
type EquipmentChoice = ReturnType<typeof findGymEquipment>[number]['type'];

function EquipmentPicker({ choose, close }: { choose: (type: EquipmentChoice) => void; close: () => void }) {
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const matches = findGymEquipment(query);

  return <section className="gym-equipment-picker" aria-label="Equipment picker" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  }}>
    <label>Search equipment<input type="search" value={query} autoFocus placeholder="Leg press, cable, dumbbell…"
      onChange={event => { setQuery(event.target.value); if (list.current) list.current.scrollTop = 0; }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        if (event.key === 'Enter' && matches.length === 1) choose(matches[0].type);
        else list.current?.querySelector('button')?.focus();
      }} /></label>
    <p role="status">{matches.length ? `${matches.length} ${matches.length === 1 ? 'result' : 'results'}` : 'No equipment matches your search.'}</p>
    {matches.length > 0 && <div ref={list} className="gym-equipment-results">
      {['Machines', 'Other equipment'].map(group => {
        const choices = matches.filter(choice => choice.group === group);
        return choices.length > 0 && <div key={group}>
          <h3>{group}</h3>
          <ul>{choices.map(choice => <li key={choice.type}>
            <button type="button" onClick={() => choose(choice.type)}>{choice.label}</button>
          </li>)}</ul>
        </div>;
      })}
    </div>}
    <button type="button" className="goal-add" onClick={close}>Close equipment search</button>
  </section>;
}

export function GymEditor({ gym, close, done }: { gym: GymProfile; close: () => void; done: () => void }) {
  const [rows, setRows] = useState<EquipmentRow[]>(() => gym.equipment.map(item => ({ ...item, key: crypto.randomUUID() })));
  const [picker, setPicker] = useState<{ row?: string } | null>(null);
  const pickerOrigin = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');

  function openPicker(event: MouseEvent<HTMLButtonElement>, row?: string) {
    pickerOrigin.current = event.currentTarget;
    setPicker({ row });
  }

  function closePicker() {
    setPicker(null);
    pickerOrigin.current?.focus({ preventScroll: true });
  }

  function chooseEquipment(type: EquipmentChoice) {
    if (picker?.row) {
      setRows(current => current.map(item => {
        if (item.key !== picker.row) return item;
        const previous = gymEquipmentType(item);
        return { ...item, type, label: previous === type || previous === 'Machine' ? item.label : '',
          comparisonKey: previous === type ? item.comparisonKey : undefined };
      }));
    } else if (picker && rows.length < 50) {
      const row = { key: crypto.randomUUID(), type, label: '' };
      setRows(current => [...current, row]);
    }
    closePicker();
  }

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
        equipment: rows.map(({ key, type, label }) => ({ type, label,
          minKg: form.get(key + '-minKg'), maxKg: form.get(key + '-maxKg'), stepKg: form.get(key + '-stepKg'),
          comparisonKey: form.get(key + '-comparisonKey'),
        })),
      });
      done();
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not save this gym.'); }
  }

  return <form className="strength-editor" aria-label={gym.id ? 'Edit gym' : 'Add gym'} onSubmit={save}>
    <label>Gym name<input name="name" required maxLength={80} defaultValue={gym.name} /></label>
    <label className="strength-check"><input name="complete" type="checkbox" defaultChecked={gym.complete} />Equipment list is complete</label>
    <button type="button" className="goal-add" disabled={rows.length >= 50} aria-expanded={!!picker && !picker.row}
      onClick={event => picker && !picker.row ? closePicker() : openPicker(event)}>Add equipment</button>
    {picker && !picker.row && <EquipmentPicker choose={chooseEquipment} close={closePicker} />}
    {rows.length > 0 && <div className="gym-equipment-list">
      {rows.map(item => {
        const title = gymEquipmentLabel(gymEquipmentType(item));
        const editing = picker?.row === item.key;
        return <fieldset key={item.key} className="gym-equipment">
          <legend>{title}</legend>
          {item.label && item.label !== title && <p className="gym-equipment-label">{item.label}</p>}
          <div className="strength-editor-grid">
            {([['minKg', 'Minimum kg', 0], ['maxKg', 'Maximum kg', 0], ['stepKg', 'Weight increment kg', 0.01]] as const)
              .map(([field, label, min]) => <label key={field}>{label}<input name={`${item.key}-${field}`} type="number"
                min={min} max={2000} step="0.01" inputMode="decimal" defaultValue={item[field]} /></label>)}
          </div>
          {(gymMachines as readonly string[]).includes(gymEquipmentType(item)) && <label>Machine scale ID (optional)
            <input key={item.type} name={item.key+'-comparisonKey'} maxLength={48} defaultValue={item.comparisonKey} />
            <small>Use the same ID only for machines with comparable kg settings.</small></label>}
          <div className="strength-actions">
            <button type="button" className="goal-add" aria-label={'Change ' + title} aria-expanded={editing}
              onClick={event => editing ? closePicker() : openPicker(event, item.key)}>Change equipment</button>
            <button type="button" className="goal-add" aria-label={'Remove ' + title}
              onClick={() => { if (editing) closePicker(); setRows(items => items.filter(row => row.key !== item.key)); }}>Remove</button>
          </div>
          {editing && <EquipmentPicker choose={chooseEquipment} close={closePicker} />}
        </fieldset>;
      })}
    </div>}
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
    <h2 id="gym-profiles-title">Gym profiles</h2>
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
