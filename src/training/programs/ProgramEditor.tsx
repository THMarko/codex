import { useMemo, useState, type FormEvent } from 'react';
import { programLimits, programMeasurement, programMeasurements, programPriorities, programSetTypes,
  type PlannedExercise, type PlannedSets, type ProgramDay, type ProgramDraft, type ProgramMeasurement } from '../../../packages/user-sync/src/strengthProgram';
import { indexExercises, searchExercises, type Exercise } from '../exercises/catalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';

export function newProgramDay(): ProgramDay { return { id: crypto.randomUUID(), name: '', exercises: [] }; }

function newSets(measurement: ProgramMeasurement): PlannedSets {
  return { id: crypto.randomUUID(), type: 'Working', count: 3, restSeconds: 90,
    minimum: measurement === 'Duration' || measurement === 'Distance' ? undefined : 8 };
}

function reorder<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const next = [...list];
  if (index + delta >= 0 && index + delta < next.length) [next[index], next[index + delta]] = [next[index + delta], next[index]];
  return next;
}

function SetEditor({ exercise, set, update, remove }: {
  exercise: PlannedExercise; set: PlannedSets; update: (value: PlannedSets) => void; remove: () => void;
}) {
  const timed = exercise.measurement === 'Duration';
  const distance = exercise.measurement === 'Distance';
  const target = timed ? 'Duration (sec)' : distance ? 'Distance (m)' : 'Minimum reps';
  const weighted = exercise.measurement === 'Weight + reps' || exercise.measurement === 'Assistance + reps';
  return <fieldset className="program-set">
    <legend>Set group</legend>
    <div className="program-inputs">
      <label>Set type<select value={set.type} onChange={e => update({ ...set, type: e.target.value as PlannedSets['type'] })}>
        {programSetTypes.map(type => <option key={type}>{type}</option>)}
      </select></label>
      <label>Sets<input type="number" min="1" max="30" required value={set.count || ''}
        onChange={e => update({ ...set, count: e.currentTarget.valueAsNumber || 0 })} /></label>
      <label>{target}<input type="number" min="1" max={timed ? 3600 : distance ? 100000 : 500} required value={set.minimum ?? ''}
        onChange={e => update({ ...set, minimum: e.currentTarget.valueAsNumber || undefined })} /></label>
      {!timed && !distance && <label>Maximum reps<input type="number" min={set.minimum ?? 1} max="500" value={set.maximum ?? ''}
        onChange={e => update({ ...set, maximum: e.currentTarget.valueAsNumber || undefined })} /></label>}
      {weighted && <label>{exercise.measurement === 'Assistance + reps' ? 'Assistance (kg)' : 'Weight (kg)'}
        <input type="number" min="0" max="2000" step="any" value={set.loadKg ?? ''}
          onChange={e => update({ ...set, loadKg: e.target.value ? e.currentTarget.valueAsNumber : undefined })} /></label>}
      <label>Rest (sec)<input type="number" min="0" max="1800" required value={set.restSeconds ?? ''}
        onChange={e => update({ ...set, restSeconds: e.target.value ? e.currentTarget.valueAsNumber : undefined })} /></label>
    </div>
    <button type="button" className="goal-add" onClick={remove}>Remove set group</button>
  </fieldset>;
}

export function ProgramEditor({ draft, update, save, busy }: {
  draft: ProgramDraft; update: (draft: ProgramDraft) => void; save: () => void; busy: boolean;
}) {
  const [selectedDay, setSelectedDay] = useState<string | undefined>(draft.days[0]?.id);
  const [query, setQuery] = useState('');
  const [visibleResults, setVisibleResults] = useState(12);
  const { catalog, failed, retry } = useExerciseCatalog(true);
  const { exercises: personal } = useStrengthWorkspace();
  const index = useMemo(() => indexExercises([...(catalog?.exercises ?? []), ...personal.filter(item => !item.archived)]), [catalog, personal]);
  const hits = query.trim() ? searchExercises(index, { query, muscle: '', equipment: '', type: '' }) : [];
  const position = Math.max(0, draft.days.findIndex(day => day.id === selectedDay));
  const day = draft.days[position];
  function search(next: string) { setQuery(next); setVisibleResults(12); }
  function updateDay(dayNext: ProgramDay) {
    update({ ...draft, days: draft.days.map(item => item.id === dayNext.id ? dayNext : item) });
  }
  function addExercise(exercise: Exercise) {
    if (!day || day.exercises.length >= programLimits.exercises) return;
    const stored = 'measurement' in exercise ? exercise.measurement : undefined;
    const measurement = programMeasurement(stored) ? stored : exercise.type === 'Mobility' ? 'Duration'
      : ['Barbell', 'Dumbbell', 'Kettlebell', 'Cable', 'Machine', 'EZ Curl Bar'].includes(exercise.equipment) ? 'Weight + reps' : 'Reps';
    updateDay({ ...day, exercises: [...day.exercises, { id: crypto.randomUUID(), exerciseId: exercise.id,
      name: exercise.name, equipment: exercise.equipment, priority: 'Primary', measurement, sets: [newSets(measurement)] }] });
    search('');
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); save(); }

  return <form className="program-editor" aria-label="Manual builder" onSubmit={submit} noValidate>
    <fieldset disabled={busy} className="program-fields">
      <label>Program name<input required maxLength={100} value={draft.name} onChange={e => update({ ...draft, name: e.target.value })} /></label>
      <div className="strength-actions">
        <label>Workout day<select value={day?.id ?? ''} onChange={e => { setSelectedDay(e.target.value); search(''); }}>
          {draft.days.map((item, index) => <option key={item.id} value={item.id}>{item.name || `Workout ${index + 1}`}</option>)}
        </select></label>
        <button type="button" className="goal-add" disabled={draft.days.length >= programLimits.days} onClick={() => {
          const added = newProgramDay(); update({ ...draft, days: [...draft.days, added] }); setSelectedDay(added.id); search('');
        }}>Add workout day</button>
      </div>
      {day && <div className="program-day">
        <div className="strength-actions">
          <label>Workout day name<input required maxLength={80} value={day.name} onChange={e => updateDay({ ...day, name: e.target.value })} /></label>
          <button type="button" className="goal-add" disabled={position === 0} onClick={() => update({ ...draft, days: reorder(draft.days, position, -1) })}>Move day earlier</button>
          <button type="button" className="goal-add" disabled={position === draft.days.length - 1}
            onClick={() => update({ ...draft, days: reorder(draft.days, position, 1) })}>Move day later</button>
          <button type="button" className="goal-add" disabled={draft.days.length === 1}
            onClick={() => { update({ ...draft, days: draft.days.filter(item => item.id !== day.id) }); setSelectedDay(undefined); }}>Remove day from draft</button>
        </div>
        <div className="program-picker">
          <label>Find an exercise<input type="search" value={query} onChange={e => search(e.target.value)} /></label>
          {failed && <button type="button" className="goal-add" onClick={retry}>Retry exercise library</button>}
          {query.trim() && <p role="status" className="exercise-status">{hits.length ? `Showing ${Math.min(visibleResults, hits.length)} of ${hits.length} matches.`
            : !catalog && !failed ? 'Loading exercise library…' : 'No matching exercises.'}</p>}
          {hits.slice(0, visibleResults).map(hit => <button key={hit.id} type="button" className="goal-add"
            disabled={day.exercises.length >= programLimits.exercises} onClick={() => addExercise(hit)}>
            Add {hit.name} <small>· {hit.id.startsWith('custom:') ? 'Custom · ' : ''}{hit.equipment}</small>
          </button>)}
          {visibleResults < hits.length && <button type="button" className="goal-add"
            onClick={() => setVisibleResults(count => count + 12)}>Show more exercises</button>}
        </div>
        {day.exercises.map((exercise, index) => {
          const replace = (next: PlannedExercise) => updateDay({ ...day, exercises: day.exercises.map(item => item.id === exercise.id ? next : item) });
          return <details className="program-exercise" key={exercise.id}>
            <summary>{exercise.name} <small>· {exercise.equipment} · {exercise.sets.reduce((count, group) => count + group.count, 0)} sets</small></summary>
            <div className="strength-actions">
              <label>Priority<select value={exercise.priority} onChange={e => replace({ ...exercise, priority: e.target.value as PlannedExercise['priority'] })}>
                {programPriorities.map(option => <option key={option}>{option}</option>)}
              </select></label>
              <label>Measurement<select value={exercise.measurement} onChange={e => {
                const measurement = e.target.value as ProgramMeasurement;
                replace({ ...exercise, measurement, sets: exercise.sets.map(group => ({ ...group, minimum: undefined, maximum: undefined, loadKg: undefined })) });
              }}>{programMeasurements.map(option => <option key={option}>{option}</option>)}</select></label>
              <button type="button" className="goal-add" disabled={index === 0}
                onClick={() => updateDay({ ...day, exercises: reorder(day.exercises, index, -1) })}>Move exercise earlier</button>
              <button type="button" className="goal-add" disabled={index === day.exercises.length - 1}
                onClick={() => updateDay({ ...day, exercises: reorder(day.exercises, index, 1) })}>Move exercise later</button>
              <button type="button" className="goal-add" onClick={() => updateDay({ ...day, exercises: day.exercises.filter(item => item.id !== exercise.id) })}>Remove exercise</button>
            </div>
            {exercise.sets.map(set => <SetEditor key={set.id} exercise={exercise} set={set}
              update={value => replace({ ...exercise, sets: exercise.sets.map(item => item.id === set.id ? value : item) })}
              remove={() => replace({ ...exercise, sets: exercise.sets.filter(item => item.id !== set.id) })} />)}
            <button type="button" className="goal-add" disabled={exercise.sets.length >= programLimits.sets}
              onClick={() => replace({ ...exercise, sets: [...exercise.sets, newSets(exercise.measurement)] })}>Add set group</button>
          </details>;
        })}
      </div>}
      <button type="submit" className="goal-add">{busy ? 'Saving…' : 'Save program version'}</button>
    </fieldset>
  </form>;
}
