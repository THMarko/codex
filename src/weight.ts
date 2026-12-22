import { useEffect, useState } from 'react';
import { userStorage, userStorageChanged } from './sync/storage';
import type { ImportedWeight } from '../apps/backend/src/intervals';

export const weightPrefix = 'forth.weight.';
export const weightDateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export type Measurement = { day: string; kg: number; savedAt: number };
export type StoredMeasurement = Measurement & { id: string; imported?: true; mirroredProvider?: true };

function readMeasurements() {
  const rows: StoredMeasurement[] = [];
  for (const id of userStorage.keys()) {
    if (!id.startsWith(weightPrefix)) continue;
    const raw = userStorage.getItem(id);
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

export function useWeightMeasurements(imported: readonly ImportedWeight[]) {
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
    window.addEventListener(userStorageChanged, refresh);
    return () => {
      window.removeEventListener(userStorageChanged, refresh);
    };
  }, []);
  const manual = [...(rows ?? [])];
  const byReading = new Map(manual.map((value, index) => [value.day + '/' + value.kg, index]));
  const providerRows: StoredMeasurement[] = imported.flatMap(row => {
    const sameReading = byReading.get(row.local_date + '/' + row.weight_kg);
    if (sameReading !== undefined) {
      manual[sameReading] = { ...manual[sameReading], mirroredProvider: true };
      return [];
    }
    return [{ id: 'intervals/' + row.local_date, day: row.local_date, kg: row.weight_kg, savedAt: 0, imported: true }];
  });
  const merged = [...manual, ...providerRows].sort((a, b) =>
    a.day.localeCompare(b.day) || Number(!!a.imported) - Number(!!b.imported) || a.savedAt - b.savedAt || a.id.localeCompare(b.id));
  return { rows: rows === null && merged.length === 0 ? null : merged, readError, refresh };
}
