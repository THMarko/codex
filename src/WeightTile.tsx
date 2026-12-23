import { useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react';
import { useWeightMeasurements, weightDateLabel, weightPrefix, type Measurement } from './weight';
import { userStorage } from './sync/storage';
import type { ImportedBodyFat, ImportedWeight } from '../apps/backend/src/intervals';
import { AnimatedValue, GlassDialog, GlassTile, closeGlassDialog, openGlassDialog } from './ui/Glass';

export default function WeightTile({ today, imported, importStatus = 'ready', openRef, bodyFat, onHistory }: {
  today: string; imported: ImportedWeight[]; openRef?: Ref<(origin: HTMLElement) => void>;
  bodyFat?: ImportedBodyFat[]; onHistory?: () => void; importStatus?: 'ready' | 'loading' | 'unavailable' | 'offline';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { rows, readError, refresh } = useWeightMeasurements(imported);
  const latest = rows?.at(-1);
  const empty = readError || importStatus === 'unavailable' ? 'Unavailable' : importStatus === 'offline' ? 'No saved measurement'
    : importStatus === 'loading' || rows === null ? 'Checking measurements…' : 'No measurement';
  const [saveError, setSaveError] = useState('');

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const kg = Number(fields.get('kg'));
    const day = String(fields.get('day') ?? '');
    if (!Number.isFinite(kg) || kg <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) {
      setSaveError('Enter a positive weight and a measurement date up to today.');
      return;
    }
    try {
      const entry: Measurement = { day, kg, savedAt: Date.now() };
      userStorage.setItem(weightPrefix + crypto.randomUUID(), JSON.stringify(entry));
    } catch {
      setSaveError('Could not save this measurement. Please try again.');
      return;
    }
    refresh();
    void closeGlassDialog(dialog.current);
  }

  function openForm(origin: HTMLElement) {
    dialog.current?.querySelector('form')?.reset();
    setSaveError('');
    openGlassDialog(dialog.current, origin);
  }

  useImperativeHandle(openRef, () => openForm);
  const latestFat = bodyFat?.at(-1);

  return <>
    <GlassTile className="weight-tile" aria-haspopup="dialog" onClick={event => openForm(event.currentTarget)}>
      <span className="weight-tile-title">Weight</span>
      {latest ? <span className="weight-value"><AnimatedValue value={latest.kg} /> <small>kg</small></span>
        : <span className="next-workout-count">{empty}</span>}
    </GlassTile>
    <GlassDialog ref={dialog} className="weight-dialog" aria-labelledby="weight-title" expanded lightOrigin>
      <h2 id="weight-title" tabIndex={-1} autoFocus>Add weight</h2>
      {latest && <p className="measurement-note">Latest · {latest.kg} kg · {weightDateLabel.format(Date.parse(latest.day))}
        {latest.imported ? ' · Intervals.icu' : latest.mirroredProvider ? ' · Manual and Intervals.icu' : ' · Manual'}</p>}
      {latestFat && <p className="measurement-note">Body fat · {latestFat.body_fat_percent}% · {weightDateLabel.format(Date.parse(latestFat.local_date))}</p>}
      {onHistory && <button type="button" className="feature-shortcut"
        onClick={() => void closeGlassDialog(dialog.current).then(onHistory)}>Weight history</button>}
      <form onSubmit={save}>
        <label>Weight (kg)
          <input name="kg" type="number" inputMode="decimal" min="0.01" step="0.01" required />
        </label>
        <label>Measurement date
          <input name="day" type="date" defaultValue={today} max={today} required />
        </label>
        {saveError && <p role="alert">{saveError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => void closeGlassDialog(dialog.current)}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </div>
      </form>
    </GlassDialog>
  </>;
}
