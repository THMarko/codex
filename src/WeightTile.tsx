import { useRef, useState, type FormEvent } from 'react';
import { useWeightMeasurements, weightDateLabel, weightPrefix, type Measurement } from './weight';
import WeightHistory from './WeightHistory';
import { userStorage } from './sync/storage';

export default function WeightTile({ today, week }: { today: string; week: Date[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const [showHistory, setShowHistory] = useState(false);
  const { rows, readError, refresh } = useWeightMeasurements();
  const latest = rows?.at(-1);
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
    dialog.current?.close();
  }

  function openForm() {
    dialog.current?.querySelector('form')?.reset();
    setSaveError('');
    dialog.current?.showModal();
  }

  return <>
    <div className="weight-card-wrap">
    <button type="button" className="card weight-tile" aria-haspopup="dialog" onClick={openForm}>
      <span className="weight-tile-title">Weight</span>
      <span className="weight-reading">
        {latest ? <>
          <span className="weight-value">{latest.kg} <small>kg</small></span>
          <time dateTime={latest.day}>{weightDateLabel.format(Date.parse(latest.day))}</time>
        </> : <>
          <span className="weight-value" aria-hidden="true">— <small>kg</small></span>
          {!readError && <span className="measurement-note">No measurement yet</span>}
        </>}
      </span>
      {readError && <span role="alert">{readError}</span>}
      <span className="weight-action"><span aria-hidden="true" className="plus">+</span>Add weight</span>
    </button>
    <button type="button" className="view-weight-history" aria-haspopup="dialog" onClick={() => {
      setShowHistory(true);
      historyDialog.current?.showModal();
    }}>View history</button>
    </div>
    <dialog ref={historyDialog} className="history-dialog" aria-label="Weight history" onClose={() => setShowHistory(false)}>
      <button type="button" className="habit-close" onClick={() => historyDialog.current?.close()}>Close</button>
      {showHistory && <WeightHistory week={week} />}
    </dialog>
    <dialog ref={dialog} className="weight-dialog" aria-labelledby="weight-title">
      <h2 id="weight-title">Add weight</h2>
      <form onSubmit={save}>
        <label>Weight (kg)
          <input name="kg" type="number" inputMode="decimal" min="0.01" step="0.01" required />
        </label>
        <label>Measurement date
          <input name="day" type="date" defaultValue={today} max={today} required />
        </label>
        {saveError && <p role="alert">{saveError}</p>}
        <div className="weight-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </div>
      </form>
    </dialog>
  </>;
}
