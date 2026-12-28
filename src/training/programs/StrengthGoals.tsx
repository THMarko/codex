import { useMemo, useState } from 'react';
import { strengthGoals, type StrengthGoal } from '../../../packages/user-sync/src/strengthProgram';
import { parseStrengthGoalProfile, type ExerciseGoal } from '../../../packages/user-sync/src/strengthEnginePreferences';
import { exerciseMeasurement, indexExercises, searchExercises, type Exercise } from '../exercises/catalog';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { saveGymModeSettings, useGymModeSettings } from './GymModeSettings';

function ExerciseChoices({ label, exercises, choose }: { label: string; exercises: readonly Exercise[]; choose: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const index = useMemo(() => indexExercises(exercises), [exercises]);
  const results = query.trim() ? searchExercises(index, { query, muscle: '', equipment: '', type: '' }).slice(0, 12) : [];
  return <div>
    <label>{label}<input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
    {query.trim() && !results.length && <p>No matching exercises.</p>}
    {results.map(item => <button className="goal-add" type="button" key={item.id} onClick={() => { choose(item.id); setQuery(''); }}>
      {item.name} · {item.equipment}
    </button>)}
  </div>;
}

export function StrengthGoals() {
  const settings = useGymModeSettings();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<{ general: StrengthGoal[]; exercises: ExerciseGoal[] } | null>(null);
  const [error, setError] = useState('');
  const { catalog, failed, retry } = useExerciseCatalog(open);
  const workspace = useStrengthWorkspace();
  const exercises = useMemo(() => [...(catalog?.exercises ?? []), ...workspace.exercises], [catalog, workspace.exercises]);
  const lookup = new Map(exercises.map(item => [item.id, item]));
  const available = new Set(['Bodyweight', ...(workspace.settings.enabled ? workspace.currentGym?.equipment.map(item => item.type) ?? [] : [])]);
  const profile = edit ?? settings.strengthGoals;
  const primary = profile.general[0] ?? '';
  const supported = exercises.filter(item => ['Reps', 'Weight + reps', 'Assistance + reps'].includes(exerciseMeasurement(item)));
  const updateGoal = (next: ExerciseGoal) => setEdit({ ...profile, exercises: profile.exercises.map(goal => goal.exerciseId === next.exerciseId ? next : goal) });
  function addExercise(id: string) {
    setEdit({ ...profile, exercises: [...profile.exercises, { exerciseId: id, kind: 'continuous', accessories: [] }] });
  }
  return <details id="strength-goals" tabIndex={-1} className="strength-program-list" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Strength goals</summary>
    {open && <form className="strength-generator" onSubmit={event => {
      event.preventDefault();
      try { saveGymModeSettings({ strengthGoals: parseStrengthGoalProfile(profile) }); setEdit(null); setError('Strength goals saved.'); }
      catch (problem) { setError(problem instanceof Error ? problem.message : 'Strength goals could not be saved.'); }
    }}>
      <label>Primary strength goal<select value={primary} onChange={event => {
        const goal = strengthGoals.find(item => item === event.currentTarget.value);
        setEdit({ ...profile, general: goal ? [goal, ...profile.general.filter(item => item !== goal && item !== primary)] : [] });
      }}><option value="">Choose a goal</option>{strengthGoals.map(goal => <option key={goal}>{goal}</option>)}</select></label>
      {primary && <fieldset><legend>Secondary strength goals</legend>{strengthGoals.filter(goal => goal !== primary).map(goal =>
        <label className="strength-goal-choice" key={goal}><input type="checkbox" checked={profile.general.includes(goal)}
          onChange={event => setEdit({ ...profile, general: event.currentTarget.checked
            ? [...profile.general, goal] : profile.general.filter(item => item !== goal) })} />{goal}</label>)}</fieldset>}
      {!catalog && !failed && <p>Loading exercise goals…</p>}
      {failed && <button type="button" className="goal-add" onClick={retry}>Retry exercise library</button>}
      {profile.exercises.length < 12 && <ExerciseChoices label="Find an exercise for a goal"
        exercises={supported.filter(item => !profile.exercises.some(goal => goal.exerciseId === item.id))} choose={addExercise} />}
      {profile.exercises.map(goal => {
        const item = lookup.get(goal.exerciseId);
        const canLoad = !!item && exerciseMeasurement(item) !== 'Reps';
        const recommendation = settings.exerciseOptimization && item ? exercises.filter(candidate => candidate.id !== item.id
          && !goal.accessories.includes(candidate.id) && available.has(candidate.equipment)
          && candidate.primaryMuscles.some(muscle => item.primaryMuscles.includes(muscle))
          && candidate.type !== 'Mobility').sort((a, b) => a.name.localeCompare(b.name))[0] : undefined;
        return <fieldset key={goal.exerciseId}><legend>{item?.name ?? 'Saved exercise'}</legend>
          <label>Goal type<select value={goal.kind} onChange={event => updateGoal({
            exerciseId: goal.exerciseId, accessories: goal.accessories,
            ...(event.currentTarget.value === 'target' ? { kind: 'target', reps: 8 } as const : { kind: 'continuous' } as const),
          })}><option value="continuous">Continuous improvement</option><option value="target">Specific target</option></select></label>
          {goal.kind === 'target' && <>
            <label>Target reps<input type="number" min="1" max="500" required value={goal.reps || ''}
              onChange={event => updateGoal({ ...goal, reps: Number(event.currentTarget.value) })} /></label>
            {canLoad && <label>{exerciseMeasurement(item) === 'Assistance + reps' ? 'Target assistance (kg)' : 'Target weight (kg)'}
              <input type="number" min="0" max="2000" step="any" value={goal.loadKg ?? ''}
                onChange={event => updateGoal({ ...goal, loadKg: event.currentTarget.value ? Number(event.currentTarget.value) : undefined })} /></label>}
            <label>Target date (optional)<input type="date" value={goal.due ?? ''}
              onChange={event => updateGoal({ ...goal, due: event.currentTarget.value || undefined })} /></label>
          </>}
          {goal.accessories.map(id => <div key={id}>{lookup.get(id)?.name ?? 'Saved accessory'}{' '}
            <button type="button" className="goal-add" onClick={() => updateGoal({ ...goal, accessories: goal.accessories.filter(item => item !== id) })}>Remove accessory</button>
          </div>)}
          {goal.accessories.length < 4 && <>
            {recommendation && <button type="button" className="goal-add" onClick={() => updateGoal({ ...goal, accessories: [...goal.accessories, recommendation.id] })}>
              Suggested accessory · {recommendation.name}
            </button>}
            <ExerciseChoices label="Find an accessory" exercises={exercises.filter(item => item.id !== goal.exerciseId && !goal.accessories.includes(item.id))}
              choose={id => updateGoal({ ...goal, accessories: [...goal.accessories, id] })} />
          </>}
          <button type="button" className="goal-add" onClick={() => setEdit({ ...profile, exercises: profile.exercises.filter(item => item.exerciseId !== goal.exerciseId) })}>Remove goal</button>
        </fieldset>;
      })}
      <button type="submit" className="goal-add" disabled={!edit}>Save strength goals</button>
      {edit && <button type="button" className="goal-add" onClick={() => { setEdit(null); setError(''); }}>Cancel changes</button>}
      {error && <p role="status">{error}</p>}
    </form>}
  </details>;
}
