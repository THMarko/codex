import { useEffect, useState } from 'react';

export const weightPrefix = 'forth.weight.';
export const weightDateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export type Measurement = { day: string; kg: number; savedAt: number };
export type StoredMeasurement = Measurement & { id: string };
export const weightChanged = 'forth-weight-changed';

function readMeasurements() {
  const rows: StoredMeasurement[] = [];
  for (const id of Object.keys(localStorage)) {
    if (!id.startsWith(weightPrefix)) continue;
    const raw = localStorage.getItem(id);
    if (!raw) continue;
    let entry: Measurement | null;
    try { entry = JSON.parse(raw); } catch { continue; }
    if (!entry || typeof entry.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.day)
      || !Number.isFinite(entry.kg) || entry.kg <= 0 || !Number.isFinite(entry.savedAt)) continue;
    const time = Date.parse(entry.day);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== entry.day) continue;
    rows.push({ ...entry, id });
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.savedAt - b.savedAt || a.id.localeCompare(b.id));
}

export function useWeightMeasurements() {
  const [rows, setRows] = useState<StoredMeasurement[] | null>(null);
  const [readError, setReadError] = useState('');
  function refresh() {
    try {
      setRows(readMeasurements());
      setReadError('');
    } catch { setReadError('Saved measurements could not be read.'); }
  }
  useEffect(() => {
    refresh();
    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(weightPrefix)) refresh();
    }
    window.addEventListener('storage', sync);
    window.addEventListener(weightChanged, refresh);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(weightChanged, refresh);
    };
  }, []);
  return { rows, readError, refresh };
}
