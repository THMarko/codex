import { useEffect, useMemo, useState } from 'react';
import catalogUrl from './exercise-catalog.json?url';
import { indexExercises, muscleGroup, searchExercises, type Exercise, type ExerciseCatalog } from './catalog';
import ExerciseMuscleMap from './ExerciseMuscleMap';
import './exercise-library.css';
import './muscle-map.css';

const pageSize = 20;
const initialFilters = { query: '', muscle: '', equipment: '', type: '' };

function ExerciseDetails({ exercise }: { exercise: Exercise }) {
  const [open, setOpen] = useState(false);
  return <details className="exercise-result" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <span>{exercise.name}</span>
      <small>{exercise.equipment} · {exercise.type}</small>
    </summary>
    {open && <ExerciseMuscleMap primary={exercise.primaryMuscles} secondary={exercise.secondaryMuscles} />}
    <dl>
      <dt>Difficulty</dt><dd>{exercise.difficulty}</dd>
    </dl>
    <ol>{exercise.instructions.map((step, index) => <li key={index}>{step}</li>)}</ol>
  </details>;
}

function Catalog({ catalog }: { catalog: ExerciseCatalog }) {
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const index = useMemo(() => indexExercises(catalog.exercises), [catalog]);
  const options = useMemo(() => ({
    muscle: [...new Set(catalog.exercises.flatMap(exercise =>
      [...exercise.primaryMuscles, ...exercise.secondaryMuscles].map(muscleGroup)))].sort(),
    equipment: [...new Set(catalog.exercises.map(exercise => exercise.equipment))].sort(),
    type: [...new Set(catalog.exercises.map(exercise => exercise.type))].sort(),
  }), [catalog]);
  const matches = useMemo(() => searchExercises(index, filters), [index, filters]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const offset = (page - 1) * pageSize;

  function filter(field: keyof typeof initialFilters, value: string) {
    setFilters(current => ({ ...current, [field]: value }));
    setPage(1);
  }

  return <>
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
      <button className="goal-add" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {pages}</span>
      <button className="goal-add" type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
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
