import { useState } from 'react';
import { heartRateSports, validZoneLimits, type HeartRateSport, type ProfileHeartRate } from './profileHeartRate';

type ZoneDraft = { unit: 'bpm' | '%'; limits: string[] };
export type HeartRateDraft = { max: string; sports: Partial<Record<HeartRateSport, ZoneDraft>> };

export function heartRateDraft(profile?: ProfileHeartRate): HeartRateDraft {
  const sports: HeartRateDraft['sports'] = {};
  for (const [sport] of heartRateSports) {
    const value = profile?.sports[sport];
    if (value) sports[sport] = { unit: value.unit, limits: value.limits.map(String) };
  }
  return { max: profile?.maxBpm !== undefined ? String(profile.maxBpm) : '', sports };
}

export function saveHeartRateDraft(draft: HeartRateDraft): ProfileHeartRate | undefined {
  const maxBpm = draft.max === '' ? undefined : Number(draft.max);
  if (maxBpm !== undefined && (!Number.isInteger(maxBpm) || maxBpm < 1 || maxBpm > 300)) {
    throw new Error('Enter a whole maximum heart rate in bpm.');
  }
  const sports: ProfileHeartRate['sports'] = {};
  for (const [sport, label] of heartRateSports) {
    const entry = draft.sports[sport];
    if (!entry || entry.limits.every(value => !value.trim())) continue;
    const limits = entry.limits.map(Number);
    if (!validZoneLimits(limits, entry.unit)) throw new Error(label + ' needs four increasing upper limits.');
    sports[sport] = { unit: entry.unit, limits };
  }
  return maxBpm !== undefined || Object.keys(sports).length ? { ...(maxBpm !== undefined ? { maxBpm } : {}), sports } : undefined;
}

const unconfigured: ZoneDraft = { unit: 'bpm', limits: ['', '', '', ''] };

export default function HeartRateSetup({ draft, onChange }: { draft: HeartRateDraft; onChange: (draft: HeartRateDraft) => void }) {
  const [sport, setSport] = useState<HeartRateSport>('RUN_OUTDOOR');
  const selected = draft.sports[sport] ?? unconfigured;
  const update = (value: ZoneDraft) => onChange({ ...draft, sports: { ...draft.sports, [sport]: value } });
  return <details className="disclosure">
    <summary>Heart rate zones</summary>
    <p className="measurement-note">Leave a sport blank to use its five-zone Intervals.icu settings. Enter the upper limits for Z1–Z4. Z5 starts above Z4.</p>
    <fieldset className="setup-fields">
      <legend>Personal settings</legend>
      <label>Profile maximum heart rate (bpm)<input type="number" min="1" max="300" step="1" inputMode="numeric" value={draft.max}
        onChange={event => onChange({ ...draft, max: event.target.value })} /></label>
      <label>Sport<select value={sport} onChange={event => setSport(event.target.value as HeartRateSport)}>
        {heartRateSports.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Zone limits in<select value={selected.unit} onChange={event =>
        update({ unit: event.target.value === '%' ? '%' : 'bpm', limits: unconfigured.limits })}>
        <option value="bpm">Beats per minute</option><option value="%">Percent of maximum heart rate</option>
      </select></label>
      {selected.unit === '%' && <p className="measurement-note">Uses your profile maximum or the maximum from Intervals.icu.</p>}
      {selected.limits.map((value, index) => <label key={index}>Z{index + 1} upper limit ({selected.unit})
        <input type="number" min="1" max={selected.unit === '%' ? 99 : 300} step="1" inputMode="numeric" value={value}
          onChange={event => {
            const next = event.target.value;
            update({ ...selected, limits: selected.limits.map((limit, i) => i === index ? next : limit) });
          }} />
      </label>)}
      {selected.limits.some(Boolean) && <button type="button" onClick={() => update({ ...selected, limits: unconfigured.limits })}>Clear sport limits</button>}
    </fieldset>
  </details>;
}
