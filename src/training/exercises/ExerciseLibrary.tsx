import { useEffect, useMemo, useState } from 'react';
import catalogUrl from './exercise-catalog.json?url';
import { indexExercises, muscleGroup, searchExercises, type Exercise, type ExerciseCatalog } from './catalog';
import ExerciseMuscleMap from './ExerciseMuscleMap';
import CustomExerciseEditor from './CustomExerciseEditor';
import { availableAtGym, useStrengthWorkspace, type CustomExercise } from './strengthWorkspace';
import './exercise-library.css';
import './muscle-map.css';
import './strength-workspace.css';

const pageSize = 20;
const initialFilters = { query: '', muscle: '', equipment: '', type: '' };

function ExerciseDetails({ exercise }: { exercise: Exercise | CustomExercise }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const custom = 'measurement' in exercise ? exercise : undefined;
  return <details className="exercise-result" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <span>{exercise.name}</span>
      <small>{exercise.equipment} · {exercise.type}{custom ? ' · Custom' : ''}</small>
    </summary>
    {open && <ExerciseMuscleMap primary={exercise.primaryMuscles} secondary={exercise.secondaryMuscles} />}
    <dl>
      {exercise.difficulty && <><dt>Difficulty</dt><dd>{exercise.difficulty}</dd></>}
      {custom && <><dt>Measurement</dt><dd>{custom.measurement}</dd></>}
    </dl>
    <ol>{exercise.instructions.map((step, index) => <li key={index}>{step}</li>)}</ol>
    {open && custom && (editing ? <CustomExerciseEditor exercise={custom} onClose={() => setEditing(false)} onSave={() => setEditing(false)} />
      : <button className="goal-add" type="button" onClick={() => setEditing(true)}>Edit custom exercise</button>)}
  </details>;
}

function Catalog({ catalog }: { catalog: ExerciseCatalog }) {
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [source, setSource] = useState('all');
  const [adding, setAdding] = useState(false);
  const [gymFilter, setGymFilter] = useState<boolean | null>(null);
  const { exercises: custom, currentGym, settings } = useStrengthWorkspace();
  const useGym = settings.enabled && currentGym && (gymFilter ?? currentGym.complete);
  const exercises = useMemo(() => {
    const privateList = custom.filter(exercise => exercise.archived === (source === 'archived'));
    const visible = source === 'all' ? [...catalog.exercises, ...privateList] : privateList;
    return visible.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  }, [catalog, custom, source]);
  const index = useMemo(() => indexExercises(exercises), [exercises]);
  const options = useMemo(() => ({
    muscle: [...new Set(catalog.exercises.flatMap(exercise =>
      [...exercise.primaryMuscles, ...exercise.secondaryMuscles].map(muscleGroup)))].sort(),
    equipment: [...new Set(catalog.exercises.map(exercise => exercise.equipment))].sort(),
    type: [...new Set(catalog.exercises.map(exercise => exercise.type))].sort(),
  }), [catalog]);
  const matches = useMemo(() => searchExercises(index, filters)
    .filter(exercise => !useGym || availableAtGym(exercise, currentGym)), [index, filters, useGym, currentGym]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const displayedPage = Math.min(page, pages);
  const offset = (displayedPage - 1) * pageSize;

  function filter(field: keyof typeof initialFilters, value: string) {
    setFilters(current => ({ ...current, [field]: value }));
    setPage(1);
  }

  return <>
    <div className="strength-actions exercise-library-actions">
      <label className="strength-select">Catalog<select value={source} onChange={event => { setSource(event.target.value); setPage(1); }}>
        <option value="all">All exercises</option><option value="custom">Custom exercises</option><option value="archived">Archived custom exercises</option>
      </select></label>
      {!adding && <button type="button" className="goal-add" onClick={() => setAdding(true)}>Add custom exercise</button>}
    </div>
    {adding && <CustomExerciseEditor onClose={() => setAdding(false)} onSave={() => {
      setAdding(false); setSource('custom'); setFilters(initialFilters); setGymFilter(false); setPage(1);
    }} />}
    {settings.enabled && currentGym && <div className="exercise-library-actions">
      <label className="strength-check"><input type="checkbox" checked={!!useGym}
        onChange={event => { setGymFilter(event.target.checked); setPage(1); }} />Available at {currentGym.name}</label>
      {!currentGym.complete && <p className="exercise-status">Equipment list is incomplete. Browse all exercises or filter by confirmed equipment.</p>}
      {useGym && <p className="exercise-status">Matches equipment categories. Check each exercise for additional gear.</p>}
    </div>}
    <div className="exercise-filters">
      <label>Search exercises<input type="search" value={filters.query}
        onChange={event => filter('query', event.target.value)} /></label>
      {([['muscle', 'Muscle group'], ['equipment', 'Equipment'], ['type', 'Training type']] as const).map(([key, title]) =>
        <label key={key}>{title}<select value={filters[key]} onChange={event => filter(key, event.target.value)}>
          <option value="">All</option>
          {options[key].map(option => <option key={option}>{option}</option>)}
        </select></label>,
      )}
    </div>
    <p role="status" className="exercise-status">{matches.length
      ? `${offset + 1}–${Math.min(offset + pageSize, matches.length)} of ${matches.length} exercises`
      : 'No exercises match your search.'}</p>
    {matches.slice(offset, offset + pageSize).map(exercise =>
      <ExerciseDetails key={exercise.id} exercise={exercise} />)}
    {pages > 1 && <nav className="exercise-pages" aria-label="Exercise result pages">
      <button className="goal-add" type="button" disabled={displayedPage <= 1} onClick={() => setPage(displayedPage - 1)}>Previous</button>
      <span>Page {displayedPage} of {pages}</span>
      <button className="goal-add" type="button" disabled={displayedPage >= pages} onClick={() => setPage(displayedPage + 1)}>Next</button>
    </nav>}
    <p className="exercise-status"><a href={catalog.metadata.source} target="_blank" rel="noreferrer">
      Free Exercise DB {catalog.metadata.version} · {catalog.metadata.license}</a></p>
  </>;
}

export default function ExerciseLibrary() {
  const [active, setActive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<ExerciseCatalog | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void fetch(catalogUrl, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('Could not load exercise data.');
      return response.json() as Promise<ExerciseCatalog>;
    }).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [active, attempt]);

  return <section className="card exercise-library" aria-label="Exercise library">
    <details onToggle={event => { if (event.currentTarget.open) setActive(true); }}>
      <summary>Exercise library</summary>
      {catalog && <Catalog catalog={catalog} />}
      {active && !catalog && !failed && <p role="status">Loading exercises…</p>}
      {failed && <p role="status">Could not load the exercise library.{' '}
        <button className="goal-add" type="button" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>
          Retry
        </button>
      </p>}
    </details>
  </section>;
}
