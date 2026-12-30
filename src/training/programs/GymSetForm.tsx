import { useEffect, useRef, useState } from 'react';
import { gymRecordedSetTypes, gymSet, gymSetKey, gymSetLoad, gymSetMetric, gymSetType, gymTargetRecommendation, maxGymSetParts,
  previousGymSet, type GymRecordedSetType, type GymSet, type GymSetTarget } from '../../../packages/user-sync/src/gymSet';
import { gymSessionDay } from '../../../packages/user-sync/src/gymAdjustment';
import type { LocalWorkout } from './GymWorkout';
import { readSetDraft, setDraftKey } from './setDraft';
import './gym-workout.css';

export function SetInput({ owner, target, session, saving, record, original, cancel, historical }: {
  owner: string | null; target: GymSetTarget; session: LocalWorkout; saving: boolean;
  record: (workout: LocalWorkout, actual: GymSet) => Promise<true | undefined>;
  original?: GymSet; cancel?: () => void; historical?: GymSet;
}) {
  const { exercise, group, number, replacement } = target;
  const measurement = replacement?.measurement ?? exercise.measurement;
  const key = owner && !original && session.draft.status === 'active'
    ? setDraftKey(owner, session.draft.id, targetKey(target), replacement?.exerciseId ?? exercise.exerciseId, measurement)
    : null;
  const [initial] = useState(() => key ? readSetDraft(key) : null);
  const [value, setValue] = useState(() => original ? original.value?.toString() ?? '' : initial?.value ?? '');
  const [load, setLoad] = useState(() => original?.loadKg?.toString() ?? initial?.load ?? '');
  const [showAddedWeight, setShowAddedWeight] = useState(initial?.showLoad ?? (original?.loadKg !== undefined));
  const [invalid, setInvalid] = useState(false);
  const [draftUnavailable, setDraftUnavailable] = useState(false);
  const submitted = useRef(false);
  const [type, setType] = useState(() => initial?.type ?? gymSetType(group, original));
  const [parts, setParts] = useState(() => initial?.parts ?? (original?.parts ?? []).map((part, index) => ({
    id: String(index), value: String(part.value), load: part.loadKg?.toString() ?? '', pause: part.pauseSeconds?.toString() ?? '',
  })));
  const [partner, setPartner] = useState(() => initial?.partner ?? (original?.supersetWith ? gymSetKey(original.supersetWith) : ''));
  useEffect(() => {
    if (!key || submitted.current) return;
    try {
      if (value || load || parts.length || partner || type !== group.type || showAddedWeight) {
        localStorage.setItem(key, JSON.stringify({ value, load, showLoad: showAddedWeight, type, parts, partner }));
      } else localStorage.removeItem(key);
      setDraftUnavailable(false);
    } catch { setDraftUnavailable(true); }
  }, [key, value, load, showAddedWeight, type, parts, partner, group.type]);
  const [showRecommendation, setShowRecommendation] = useState(true);
  const [showPrevious, setShowPrevious] = useState(true);
  const [suggestedAt] = useState(() => new Date(Math.max(Date.now(), Date.parse(session.draft.startedAt))).toISOString());
  const metric = gymSetMetric(measurement);
  const loadLabel = gymSetLoad(measurement);
  const optionalAddedWeight = measurement === 'Reps';
  const actualSets = session.draft.gymSets ?? [];
  const latest = original ? undefined : previousGymSet(actualSets, exercise.id, replacement);
  const recent = original ? undefined : latest ?? historical;
  const previous = recent?.value === null ? undefined : recent;
  const usedPartners = new Set(actualSets.filter(set => set !== original && set.supersetWith).map(set => gymSetKey(set.supersetWith!)));
  const partners = actualSets.filter(set => set.exerciseId !== exercise.id && !set.supersetWith && !usedPartners.has(gymSetKey(set)));
  const suggestion = original ? original.recommendation : showRecommendation ? gymTargetRecommendation(target, suggestedAt) : undefined;
  const multistage = type === 'Drop' || type === 'Rest-pause';
  const plan = session.draft.gymWorkout;
  const sessionDay = plan && gymSessionDay(plan.day, session.draft.gymAdjustments?.added);
  function changePart(id: string, field: 'value' | 'load' | 'pause', next: string) {
    setParts(items => items.map(item => item.id === id ? { ...item, [field]: next } : item));
  }
  async function saveValues(recordedValue: number | null, loadKg: number | undefined) {
    if (saving || submitted.current || !sessionDay) return;
    const linked = type === 'Superset' && partner ? partners.find(set => gymSetKey(set) === partner) : undefined;
    if (type === 'Superset' && partner && !linked) { setInvalid(true); return; }
    const recordedAt = original?.recordedAt ?? new Date(Math.max(Date.now(), Date.parse(suggestedAt))).toISOString();
    const actual = gymSet(sessionDay, { exerciseId: exercise.id, groupId: group.id, number, extra: target.extra, replacement,
      type: type === group.type ? undefined : type, value: recordedValue, loadKg, recordedAt, recommendation: suggestion,
      ...(linked ? { supersetWith: { exerciseId: linked.exerciseId, groupId: linked.groupId, number: linked.number } } : {}),
      ...(multistage && parts.length ? { parts: parts.map(part => ({
        value: part.value.trim() ? Number(part.value) : NaN,
        loadKg: part.load.trim() ? Number(part.load) : undefined,
        pauseSeconds: type === 'Rest-pause' && part.pause.trim() ? Number(part.pause) : undefined,
      })) } : {}),
    }, session.draft.startedAt);
    if (!actual) { setInvalid(true); return; }
    submitted.current = true;
    setInvalid(false);
    let committed: true | undefined;
    try {
      committed = await record(session, actual);
      if (committed && key) {
        try { localStorage.removeItem(key); } catch { /* The set is committed. */ }
      }
    } finally {
      if (!committed) submitted.current = false;
    }
  }
  return <form className="card gym-set-input" aria-label={original ? 'Edit recorded set' : 'Record set'} onSubmit={event => {
    event.preventDefault();
    void saveValues(value.trim() ? Number(value) : original?.value === null ? null : NaN, load.trim() ? Number(load) : undefined);
  }}>
    <h2>{replacement?.name ?? exercise.name}</h2>
    {replacement && <p>In place of {exercise.name}</p>}
    <p>{type} · {group.count === 0 ? `Set ${number}` : target.extra ? `Extra set ${number - group.count}` : `Set ${number} of ${group.count}`}</p>
    {!target.extra && !replacement && <p>Target · {group.minimum}{group.maximum && group.maximum !== group.minimum ? `–${group.maximum}` : ''} {metric.unit}
      {group.loadKg === undefined ? '' : ` · ${group.loadKg} kg${exercise.measurement === 'Assistance + reps' ? ' assistance' : ''}`}</p>}
    <div className="gym-set-fields">
      <div className="gym-number-control">
        <button className="goal-add" type="button" aria-label={'Decrease ' + metric.label} disabled={saving}
          onClick={() => setValue(String(Math.max(1, (Number(value) || 1) - 1)))}>−</button>
        <label>{metric.label}<input type="number" inputMode="numeric" required={original?.value !== null} min="1" max={metric.max} value={value}
          disabled={saving} onChange={event => setValue(event.target.value)} /></label>
        <button className="goal-add" type="button" aria-label={'Increase ' + metric.label} disabled={saving}
          onClick={() => setValue(String(Math.min(metric.max, (Number(value) || 0) + 1)))}>+</button>
      </div>
      {loadLabel && (!optionalAddedWeight || showAddedWeight) && <label>{loadLabel} <small>(optional)</small><input type="number" inputMode="decimal" min="0" max="2000" step="any"
        value={load} disabled={saving} onChange={event => setLoad(event.target.value)} /></label>}
    </div>
    <details className="gym-set-options" open={(!!original && (original.type !== undefined || !!original.parts?.length || !!original.supersetWith)) || undefined}>
      <summary>Set options</summary>
      <label>Set type<select value={type} disabled={saving}
        onChange={event => setType(event.currentTarget.value as GymRecordedSetType)}>
        {gymRecordedSetTypes.map(option => <option key={option}>{option}</option>)}
      </select></label>
      {type === 'Superset' && <label>Pair with a recorded set<select value={partner} disabled={saving}
        onChange={event => setPartner(event.currentTarget.value)}>
        <option value="">First set of a pair</option>
        {partners.map(set => <option value={gymSetKey(set)} key={gymSetKey(set)}>
          {sessionDay?.exercises.find(item => item.id === set.exerciseId)?.name ?? 'Exercise'} · Set {set.number}
        </option>)}
      </select></label>}
      {multistage && <>
        {parts.map((part, index) => <fieldset key={part.id} className="gym-set-fields">
          <legend>Part {index + 2}</legend>
          <label>{metric.label}<input type="number" inputMode="numeric" required min="1" max={metric.max}
            value={part.value} disabled={saving} onChange={event => changePart(part.id, 'value', event.target.value)} /></label>
          {loadLabel && <label>{loadLabel}<input type="number" inputMode="decimal" min="0" max="2000" step="any"
            value={part.load} disabled={saving} onChange={event => changePart(part.id, 'load', event.target.value)} /></label>}
          {type === 'Rest-pause' && <label>Pause (sec)<input type="number" inputMode="numeric" min="0" max="1800"
            value={part.pause} disabled={saving} onChange={event => changePart(part.id, 'pause', event.target.value)} /></label>}
          <button className="goal-add" type="button" disabled={saving}
            onClick={() => setParts(parts.filter(item => item.id !== part.id))}>Remove part</button>
        </fieldset>)}
        {parts.length < maxGymSetParts && <button className="goal-add" type="button" disabled={saving}
          onClick={() => setParts([...parts, { id: crypto.randomUUID(), value: '', load: '', pause: '' }])}>Add part</button>}
      </>}
    </details>
    {!original && !target.extra && !replacement && <label className="gym-exercise-complete">
      <input type="checkbox" checked={showRecommendation} onChange={event => setShowRecommendation(event.currentTarget.checked)} />
      Show recommendation from plan
    </label>}
    {!original && previous && <label className="gym-exercise-complete"><input type="checkbox" checked={showPrevious}
      onChange={event => setShowPrevious(event.currentTarget.checked)} />Show previous set</label>}
    {showPrevious && previous && <p>{latest ? 'Previous set' : 'Last comparable workout'} · {previous.value} {metric.unit}{previous.loadKg === undefined ? '' : ' · ' + previous.loadKg + ' kg'}</p>}
    {draftUnavailable && <p role="status">Save the set before closing. This browser could not keep the unfinished entry.</p>}
    {invalid && <p role="alert">Check the recorded values before saving this set.</p>}
    <div className="strength-actions gym-log-actions">
      {optionalAddedWeight && !showAddedWeight && <button className="goal-add" type="button" disabled={saving}
        onClick={() => setShowAddedWeight(true)}>Add weight</button>}
      {showPrevious && previous && <button className="goal-add" type="button" disabled={saving} onClick={() => {
        setValue(String(previous.value)); setLoad(previous.loadKg?.toString() ?? ''); setInvalid(false);
        if (previous.loadKg !== undefined) setShowAddedWeight(true);
      }}>Copy previous set</button>}
      {!original && suggestion && !multistage && type !== 'Superset' && type !== 'Failure' && <button className="goal-add" type="button" disabled={saving}
        onClick={() => { setValue(String(suggestion.value)); setLoad(suggestion.loadKg?.toString() ?? ''); }}>Use target as input</button>}
      {!original && showPrevious && previous && !multistage && type !== 'Superset' && <button className="goal-add" type="button" disabled={saving}
        onClick={() => void saveValues(previous.value, previous.loadKg)}>Repeat and save</button>}
    </div>
    <div className="gym-save-row">
      <button className="goal-add gym-save-set" type="submit" disabled={saving}>
        {saving ? 'Saving…' : original ? 'Save correction' : session.draft.status === 'completed' ? 'Save set' : target.extra && group.count > 0 ? 'Save extra set' : 'Save set'}
      </button>
      {cancel && <button className="goal-add" type="button" disabled={saving} onClick={cancel}>Cancel</button>}
    </div>
  </form>;
}

export const targetKey = (target: GymSetTarget) => gymSetKey({
  exerciseId: target.exercise.id, groupId: target.group.id, number: target.number,
});
