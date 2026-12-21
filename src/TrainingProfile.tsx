import { useEffect, useRef, useState, type FormEvent } from 'react';
import { weekdays } from './journal';
import { equipmentOptions, profileKey, readTrainingProfile, validTrainingMinutes, type TrainingProfile as Profile } from './planningProfile';

export default function TrainingProfile() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [days, setDays] = useState<number[]>([]);
  const [opening, setOpening] = useState<Profile | null>(null);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  function refresh() {
    try {
      setProfile(readTrainingProfile());
      setLoadError('');
    } catch { setLoadError('Could not read your training setup on this device.'); }
  }
  useEffect(() => {
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === profileKey) refresh();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (editing && !dialog.current?.open) dialog.current?.showModal();
  }, [editing]);

  function openSetup() {
    try {
      const current = readTrainingProfile();
      setOpening(current);
      setDays(current?.availability.map(slot => slot.weekday) ?? []);
      setFormError('');
      setNotice('');
      setEditing(true);
    } catch { setLoadError('Could not open your training setup on this device.'); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next: Profile = {
      availability: weekdays.flatMap((_, index) => {
        const weekday = index + 1;
        return days.includes(weekday) ? [{ weekday, minutes: Number(fields.get('minutes-' + weekday)) }] : [];
      }),
      equipment: equipmentOptions.filter(option => fields.has(option.id)).map(option => option.id),
      constraints: String(fields.get('constraints') ?? '').trim(),
    };
    if (next.availability.some(slot => !validTrainingMinutes(slot.minutes)) || next.constraints.length > 500) {
      setFormError('Enter valid minutes for each available day and keep notes under 500 characters.');
      return;
    }
    try {
      if (JSON.stringify(readTrainingProfile()) !== JSON.stringify(opening)) {
        refresh();
        setFormError('Your training setup changed elsewhere. Reopen it to see the latest version.');
        return;
      }
      localStorage.setItem(profileKey, JSON.stringify({ version: 1, ...next }));
      window.dispatchEvent(new Event('forth-training-setup-changed'));
      refresh();
      dialog.current?.close();
      setNotice('Training setup saved.');
    } catch { setFormError('Could not save your training setup on this device.'); }
  }

  const equipment = equipmentOptions.filter(option => profile?.equipment.includes(option.id)).map(option => option.label);
  return <section className="card training-profile" aria-labelledby="training-profile-title">
    <div className="tile-heading">
      <h2 id="training-profile-title">Training setup</h2>
      <button type="button" className="goal-add" aria-haspopup="dialog" onClick={openSetup}>
        {profile ? 'Edit setup' : 'Set up training'}
      </button>
    </div>
    {loadError ? <p role="alert">{loadError}</p> : profile ? <dl className="training-profile-summary">
      <div><dt>Availability</dt><dd>{profile.availability.length
        ? profile.availability.map(({ weekday, minutes }) => weekdays[weekday - 1].slice(0, 3) + ' ' + minutes + ' min').join(' · ')
        : 'No days selected'}</dd></div>
      <div><dt>Equipment and facilities</dt><dd>{equipment.join(', ') || 'None selected'}</dd></div>
      {profile.constraints && <div><dt>Planning notes</dt><dd>{profile.constraints}</dd></div>}
    </dl> : <p className="empty">Set your usual availability and equipment for future training plans.</p>}
    <p className="status" role="status">{notice}</p>
    <dialog ref={dialog} className="weight-dialog setup-dialog" aria-labelledby="setup-editor-title" onClose={() => setEditing(false)}>
      <h2 id="setup-editor-title">Training setup</h2>
      {editing && <form onSubmit={save}>
        <fieldset className="setup-fields">
          <legend>Weekly availability</legend>
          {weekdays.map((name, index) => {
            const weekday = index + 1;
            const enabled = days.includes(weekday);
            return <div className="setup-day" key={name}>
              <label><input type="checkbox" checked={enabled} onChange={event => {
                if (event.target.checked) setDays([...days, weekday]);
                else setDays(days.filter(day => day !== weekday));
              }} />{name}</label>
              <input aria-label={name + ' minutes'} type="number" inputMode="numeric" name={'minutes-' + weekday} min="1" max="1440" step="1"
                placeholder="min" defaultValue={opening?.availability.find(slot => slot.weekday === weekday)?.minutes}
                required={enabled} disabled={!enabled} />
            </div>;
          })}
        </fieldset>
        <fieldset className="setup-fields setup-equipment">
          <legend>Equipment and facilities</legend>
          {equipmentOptions.map(({ id, label }) => <label key={id}>
            <input type="checkbox" name={id} defaultChecked={opening?.equipment.includes(id)} />{label}
          </label>)}
        </fieldset>
        <label>Planning notes<textarea name="constraints" maxLength={500} rows={3} defaultValue={opening?.constraints} /></label>
        {formError && <p role="alert">{formError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary">Save setup</button>
        </div>
      </form>}
    </dialog>
  </section>;
}
