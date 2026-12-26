import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GlassCheck, GlassDialog, closeGlassDialog, openGlassDialog } from './ui/Glass';
import { weekdays } from './journal';
import HeartRateSetup, { heartRateDraft, saveHeartRateDraft } from './training/HeartRateSetup';
import { equipmentOptions, profileKey, readTrainingProfile, type TrainingProfile as Profile } from './planningProfile';
import { userStorage, userStorageChanged } from './sync/storage';

export default function TrainingProfile({ readOnly = false }: { readOnly?: boolean }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [days, setDays] = useState<number[]>([]);
  const [opening, setOpening] = useState<Profile | null>(null);
  const [heartRate, setHeartRate] = useState(() => heartRateDraft());
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  function refresh() {
    try {
      setProfile(readTrainingProfile());
      setLoadError('');
    } catch { setLoadError('Could not read your training setup.'); }
  }
  useEffect(() => {
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, []);
  useEffect(() => {
    if (editing) openGlassDialog(dialog.current);
  }, [editing]);

  function openSetup() {
    try {
      const current = readTrainingProfile();
      setOpening(current);
      setHeartRate(heartRateDraft(current?.heartRate));
      setDays(current?.availability.map(slot => slot.weekday) ?? []);
      setFormError('');
      setNotice('');
      setEditing(true);
    } catch { setLoadError('Could not open your training setup.'); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next: Profile = {
      availability: weekdays.flatMap((_, index) => {
        const weekday = index + 1;
        return days.includes(weekday) ? [opening?.availability.find(slot => slot.weekday === weekday) ?? { weekday }] : [];
      }),
      equipment: equipmentOptions.filter(option => fields.has(option.id)).map(option => option.id),
      constraints: String(fields.get('constraints') ?? '').trim(),
    };
    if (next.constraints.length > 500) {
      setFormError('Keep notes under 500 characters.');
      return;
    }
    try { next.heartRate = saveHeartRateDraft(heartRate); }
    catch (error) { setFormError(error instanceof Error ? error.message : 'Check the heart rate zone settings.'); return; }
    try {
      if (JSON.stringify(readTrainingProfile()) !== JSON.stringify(opening)) {
        refresh();
        setFormError('Your training setup changed elsewhere. Reopen it to see the latest version.');
        return;
      }
      userStorage.setItem(profileKey, JSON.stringify({ version: 1, ...next }));
      refresh();
      void closeGlassDialog(dialog.current);
      setNotice('Training setup saved.');
    } catch { setFormError('Could not save your training setup.'); }
  }

  const equipment = equipmentOptions.filter(option => profile?.equipment.includes(option.id)).map(option => option.label);
  return <section id="training-profile" tabIndex={-1} className="card training-profile" aria-labelledby="training-profile-title">
    <div className="tile-heading">
      <h2 id="training-profile-title">Training setup</h2>
      {!readOnly && <button type="button" className="goal-add" aria-haspopup="dialog" onClick={openSetup}>
        {profile ? 'Edit setup' : 'Set up training'}
      </button>}
    </div>
    {loadError ? <p role="alert">{loadError}</p> : profile ? <dl className="training-profile-summary">
      <div><dt>Availability</dt><dd>{profile.availability.length
        ? profile.availability.map(({ weekday }) => weekdays[weekday - 1].slice(0, 3)).join(' · ')
        : 'No days selected'}</dd></div>
      <div><dt>Equipment and facilities</dt><dd>{equipment.join(', ') || 'None selected'}</dd></div>
      {profile.constraints && <div><dt>Planning notes</dt><dd>{profile.constraints}</dd></div>}
    </dl> : <p className="empty">{readOnly ? 'No training setup saved.' : 'Set your usual availability and equipment for future training plans.'}</p>}
    <p className="status" role="status">{notice}</p>
    {!readOnly && <GlassDialog ref={dialog} className="weight-dialog setup-dialog" aria-labelledby="setup-editor-title" onClose={() => setEditing(false)}>
      <h2 id="setup-editor-title">Training setup</h2>
      {editing && <form onSubmit={save}>
        <fieldset className="setup-fields">
          <legend>Weekly availability</legend>
          {weekdays.map((name, index) => {
            const weekday = index + 1;
            const enabled = days.includes(weekday);
            return <div className="setup-day" key={name}>
              <label><GlassCheck variant="switch" checked={enabled} onChange={event => {
                if (event.target.checked) setDays([...days, weekday]);
                else setDays(days.filter(day => day !== weekday));
              }} />{name}</label>
            </div>;
          })}
        </fieldset>
        <fieldset className="setup-fields setup-equipment">
          <legend>Equipment and facilities</legend>
          {equipmentOptions.map(({ id, label }) => <label key={id}>
            <GlassCheck name={id} defaultChecked={opening?.equipment.includes(id)} />{label}
          </label>)}
        </fieldset>
        <label>Planning notes<textarea name="constraints" maxLength={500} rows={3} defaultValue={opening?.constraints} /></label>
        <HeartRateSetup draft={heartRate} onChange={setHeartRate} />
        {formError && <p role="alert">{formError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => void closeGlassDialog(dialog.current)}>Cancel</button>
          <button type="submit" className="primary">Save setup</button>
        </div>
      </form>}
    </GlassDialog>}
  </section>;
}
