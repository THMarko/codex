import { useState, type FormEvent } from 'react';
import { extraGymSetTargets, gymLoggedVolume, gymSetKey, gymSetMetric, gymSetType, nextGymSet } from '../../../packages/user-sync/src/gymSet';
import { gymSessionDay, orderedGymExercises } from '../../../packages/user-sync/src/gymAdjustment';
import type { LocalWorkout, useGymWorkout } from './GymWorkout';
import { saveGymTemplate, templateFromGymWorkout } from './gymTemplates';
import { gymHistoryComparison } from './gymPerformance';
import { SetInput, targetKey } from './GymSetForm';

export function GymWorkoutHistory({ session, workout, showMetrics = true }: {
  session: LocalWorkout; showMetrics?: boolean; workout: ReturnType<typeof useGymWorkout>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState('');
  const [naming, setNaming] = useState(false);
  const [templateFeedback, setTemplateFeedback] = useState('');
  const { draft } = session;
  const blocked = workout.conflicts.find(item => item.draft.id === draft.id && item.conflict?.reason === 'active_session');
  const otherId = blocked?.conflict?.session?.id;
  const otherActive = !!otherId && workout.active.some(item => item.draft.id === otherId);
  if (!draft.gymWorkout) return null;
  const day = gymSessionDay(draft.gymWorkout.day, draft.gymAdjustments?.added);
  const exercises = orderedGymExercises(day, draft.gymAdjustments?.order);
  const actual = draft.gymSets ?? [];
  const skipped = draft.gymAdjustments?.skipped ?? [];
  const swaps = draft.gymAdjustments?.swaps ?? {};
  const minutes = Math.max(0, Math.round((Date.parse(draft.finishedAt ?? draft.startedAt) - Date.parse(draft.startedAt)) / 60_000));
  const targets = exercises.flatMap(exercise => exercise.sets.flatMap(group => {
    const target = nextGymSet({ ...day, exercises: [{ ...exercise, sets: [group] }] }, actual, skipped);
    return target ? [{ ...target, replacement: swaps[exercise.id] }] : [];
  }));
  const extras = extraGymSetTargets({ ...day, exercises }, actual).map(target => ({
    ...target, replacement: swaps[target.exercise.id],
  }));
  const choices = [...targets, ...extras];
  const choice = choices.find(target => targetKey(target) === selected) ?? choices[0];
  const sets = actual.flatMap(set => {
    const exercise = day.exercises.find(item => item.id === set.exerciseId);
    const group = exercise?.sets.find(item => item.id === set.groupId);
    return exercise && group ? [{ set, exercise, group }] : [];
  });
  const comparison = gymHistoryComparison(draft, workout.history.map(item => item.draft));
  const volume = sets.reduce((total, { set, exercise }) => total + gymLoggedVolume(set, set.replacement?.measurement ?? exercise.measurement), 0);
  function saveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const name = String(new FormData(event.currentTarget).get('name') ?? '');
      saveGymTemplate({ ...templateFromGymWorkout(draft), name });
      setTemplateFeedback('Template saved.');
      setNaming(false);
    } catch (error) {
      setTemplateFeedback(error instanceof Error ? error.message : 'Template could not be saved.');
    }
  }
  return <section aria-label="Gym workout summary">
    {showMetrics && <dl className="workout-totals">
      <div><dt>Duration</dt><dd>{minutes} min</dd></div>
      <div><dt>Exercises recorded</dt><dd>{new Set(actual.map(set => set.exerciseId)).size}</dd></div>
      <div><dt>Recorded sets</dt><dd>{sets.length}</dd></div>
      {comparison.changePercent !== undefined && <div><dt>Load vs previous comparable workout</dt>
        <dd>{comparison.changePercent > 0 ? '+' : ''}{comparison.changePercent}%</dd></div>}
      {volume > 0 && <div><dt>Logged load volume</dt><dd>{volume.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg</dd></div>}
      {!!draft.gymAdjustments?.skippedExercises?.length && <div><dt>Skipped exercises</dt><dd>{draft.gymAdjustments.skippedExercises.length}</dd></div>}
      {skipped.length > 0 && <div><dt>Skipped sets</dt><dd>{skipped.length}</dd></div>}
      </dl>}
    {showMetrics && comparison.records.length > 0 && <ul aria-label="Personal bests in saved history">{comparison.records.map(item =>
      <li key={item.name + '/' + item.reps}>{item.name} · {item.kg} kg for {item.reps} reps · Personal best</li>)}</ul>}
    {blocked && <div>
      <p>Finish the other active workout before syncing this saved draft.</p>
      <button className="goal-add" type="button" disabled={otherActive || workout.saving}
        onClick={() => void workout.retryActiveStart(draft.id)}>Retry this workout sync</button>
    </div>}
    {workout.error && <p role="alert">{workout.error}</p>}
    {naming ? <form className="habit-form" onSubmit={saveTemplate}>
      <label>Template name<input name="name" required maxLength={100} defaultValue={draft.title} /></label>
      <div className="habit-actions">
        <button type="submit" className="goal-add">Save template</button>
        <button type="button" className="goal-add" onClick={() => setNaming(false)}>Cancel</button>
      </div>
    </form> : <button className="goal-add" type="button" onClick={() => {
      setTemplateFeedback(''); setNaming(true);
    }}>Save as template</button>}
    {templateFeedback && <p role="status">{templateFeedback}</p>}
    <ol className="gym-history-sets">
      {sets.map(({ set, exercise, group }) => {
        const key = gymSetKey(set);
        const measurement = set.replacement?.measurement ?? exercise.measurement;
        const name = set.replacement?.name ?? exercise.name;
        return <li key={key}>
          <div className="gym-recorded-row">
            <span>{name} · {gymSetType(group, set)} · Set {set.number} · {set.value === null ? 'Result unrecorded' : set.value + ' ' + gymSetMetric(measurement).unit}
              {set.loadKg !== undefined && (measurement === 'Assistance + reps' ? ' · ' + set.loadKg + ' kg assistance' : ' · ' + set.loadKg + ' kg')}
              {set.replacement && <small> · In place of {exercise.name}</small>}
            </span>
            {editing !== key && <button type="button" className="goal-add" disabled={workout.saving}
              aria-label={'Edit ' + name + ' · Set ' + set.number}
              onClick={() => { setAdding(false); setEditing(key); }}>Edit</button>}
          </div>
          {set.parts && <ul>{set.parts.map((part, index) => <li key={index}>Part {index + 2} · {part.value} {gymSetMetric(measurement).unit}
            {part.loadKg === undefined ? '' : ' · ' + part.loadKg + ' kg'}
            {part.pauseSeconds === undefined ? '' : ' · ' + part.pauseSeconds + ' sec pause'}</li>)}</ul>}
          {editing === key && <SetInput owner={workout.owner} target={{ exercise, group, number: set.number, extra: set.extra, replacement: set.replacement }}
            session={session} saving={workout.saving} original={set} cancel={() => setEditing(null)}
            record={(item, corrected) => workout.correct(item, corrected, () => setEditing(null))} />}
        </li>;
      })}
    </ol>
    {adding && choice ? <>
      <label>Exercise and set<select value={targetKey(choice)} onChange={event => setSelected(event.currentTarget.value)}>
        {choices.map(target => <option value={targetKey(target)} key={targetKey(target)}>
          {target.replacement?.name ?? target.exercise.name} · {target.group.type} · {target.extra && target.group.count > 0 ? 'Extra ' : ''}set {target.number}
        </option>)}
      </select></label>
      <SetInput owner={workout.owner} key={targetKey(choice)} session={session} target={choice} saving={workout.saving} cancel={() => setAdding(false)}
        record={(item, set) => workout.record(item, set, () => setAdding(false))} />
    </> : choice && <button className="goal-add" type="button" disabled={workout.saving}
      onClick={() => { setEditing(null); setAdding(true); }}>Add missed set</button>}
  </section>;
}
