import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { catalogExercise, indexExercises, muscleGroup, searchExercises, type Exercise, type ExerciseCatalog } from './catalog';
import { destinationHref, type Destination } from '../../navigation/routes';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import { recentGymExercises } from '../programs/gymPerformance';
import { ExerciseDemo } from './ExerciseDemo';
import ExerciseMuscleMap from './ExerciseMuscleMap';
import CustomExerciseEditor from './CustomExerciseEditor';
import { availableAtGym, useStrengthWorkspace, type CustomExercise } from './strengthWorkspace';
import { useExerciseCatalog } from './useExerciseCatalog';
import { ExerciseHashtags, MuscleHashtagFilters } from './ExerciseHashtags';
import './exercise-library.css';
import './muscle-map.css';
import './strength-workspace.css';

const pageSize = 20;
const initialFilters = { query: '', muscle: '', equipment: '', type: '' };

function ExerciseDetails({ exercise, availability }: { exercise: Exercise | CustomExercise; availability?: string }) {
  const [editing, setEditing] = useState(false);
  const custom = 'archived' in exercise ? exercise : undefined;
  return <section className="exercise-detail" id="exercise-detail" tabIndex={-1} aria-labelledby="exercise-detail-title">
    <h2 id="exercise-detail-title">{exercise.name}</h2>
    <p>{exercise.equipment} · {exercise.type}{custom ? ' · Custom' : ''}</p>
    <ExerciseHashtags exercise={exercise} />
    {exercise.requiredEquipment && exercise.requiredEquipment.length > 0 && <p>Requires {exercise.requiredEquipment.join(' · ')}</p>}
    {availability && <p>{availability}</p>}
    <ExerciseDemo exerciseId={exercise.id} name={exercise.name} shares={exercise.muscleShares} />
    <ExerciseMuscleMap primary={exercise.primaryMuscles} secondary={exercise.secondaryMuscles} />
    <dl>
      {exercise.difficulty && <><dt>Difficulty</dt><dd>{exercise.difficulty}</dd></>}
      {custom && <><dt>Measurement</dt><dd>{custom.measurement}</dd></>}
    </dl>
    <ol>{exercise.instructions?.map((step, index) => <li key={index}>{step}</li>)}</ol>
    {custom && (editing ? <CustomExerciseEditor exercise={custom} onClose={() => setEditing(false)} onSave={() => setEditing(false)} />
      : <button className="goal-add" type="button" onClick={() => setEditing(true)}>Edit custom exercise</button>)}
  </section>;
}

type LibraryView = {
  recent: WorkoutDraft[];
  owner: string;
  selected?: string;
  navigate: (destination: Destination) => void;
};

function savedSearch(key: string) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (value && ['all', 'custom', 'archived'].includes(value.source)
      && Number.isInteger(value.page) && value.page > 0
      && Object.keys(initialFilters).every(field => typeof value.filters?.[field] === 'string')
      && (value.gymFilter === null || typeof value.gymFilter === 'boolean')) return value as {
      filters: typeof initialFilters; source: string; page: number; gymFilter: boolean | null;
    };
  } catch { /* The library can run without session storage. */ }
  return { filters: initialFilters, source: 'all', page: 1, gymFilter: null };
}

function Catalog({ catalog, recent, owner, selected, navigate }: LibraryView & { catalog: ExerciseCatalog }) {
  const key = 'forth.exercise-search.v1.' + owner;
  const [initial] = useState(() => savedSearch(key));
  const [filters, setFilters] = useState(initial.filters);
  const [page, setPage] = useState(initial.page);
  const [source, setSource] = useState(initial.source);
  const [adding, setAdding] = useState(false);
  const [gymFilter, setGymFilter] = useState<boolean | null>(initial.gymFilter);
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify({ filters, source, page, gymFilter })); }
    catch { /* Browsing remains available without session storage. */ }
  }, [filters, source, page, gymFilter, key]);
  const { exercises: custom, currentGym, settings } = useStrengthWorkspace();
  const useGym = currentGym && (gymFilter ?? (settings.enabled && currentGym.complete));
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

  const details = selected && (custom.find(exercise => exercise.id === selected) ?? catalogExercise(catalog, selected));
  function openExercise(event: MouseEvent<HTMLAnchorElement>, destination: Destination) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(destination);
  }

  const recents = !filters.query && source === 'all' ? recentGymExercises(recent) : [];
  return <>
    {selected && (details ? <ExerciseDetails key={details.id} exercise={details}
      availability={currentGym ? (availableAtGym(details, currentGym) ? 'Available at ' : 'Equipment not confirmed at ') + currentGym.name : undefined} /> : <p role="status">This exercise is unavailable.</p>)}
    <div hidden={!!selected}>
    <h2 id="exercise-library-title">Exercise library</h2>
    <label className="library-search">Search exercises<input type="search" value={filters.query} placeholder="Fekvenyomás, #vádli, push-up"
      onChange={event => filter('query', event.target.value)} /></label>
    <MuscleHashtagFilters query={filters.query} onChange={query => filter('query', query)} />
    {recents.length > 0 && <div className="gym-recent"><h3>Recent exercises</h3>{recents.map(item =>
      <button className="goal-add" type="button" key={item.exerciseId} onClick={() => {
        setSource('all'); setGymFilter(false); setFilters({ ...initialFilters, query: item.name }); setPage(1);
      }}>{item.name}</button>)}</div>}
    <details className="gym-recorded"><summary>Exercise filters</summary>
    <div className="glass-disclosure-content">
    <div className="strength-actions exercise-library-actions">
      <label className="strength-select">Catalog<select value={source} onChange={event => { setSource(event.target.value); setPage(1); }}>
        <option value="all">All exercises</option><option value="custom">Custom exercises</option><option value="archived">Archived custom exercises</option>
      </select></label>
    </div>
    {currentGym && <div className="exercise-library-actions">
      <label className="strength-check"><input type="checkbox" checked={!!useGym}
        onChange={event => { setGymFilter(event.target.checked); setPage(1); }} />Available at {currentGym.name}</label>
      {!currentGym.complete && <p className="exercise-status">Equipment list is incomplete. Browse all exercises or filter by confirmed equipment.</p>}
      {useGym && <p className="exercise-status">Shows exercises whose required equipment is listed in this gym.</p>}
    </div>}
    <div className="exercise-filters">
      {([['muscle', 'Muscle group'], ['equipment', 'Equipment'], ['type', 'Training type']] as const).map(([key, title]) =>
        <label key={key}>{title}<select value={filters[key]} onChange={event => filter(key, event.target.value)}>
          <option value="">All</option>
          {options[key].map(option => <option key={option}>{option}</option>)}
        </select></label>,
      )}
    </div>
    </div>
    </details>
    {!adding && <button type="button" className="goal-add" onClick={() => setAdding(true)}>Add custom exercise</button>}
    {adding && <CustomExerciseEditor onClose={() => setAdding(false)} onSave={item => {
      setAdding(false); setSource('custom'); setFilters({ ...initialFilters, query: item.name }); setGymFilter(false); setPage(1);
    }} />}
    <p role="status" className="exercise-status">{matches.length
      ? `${offset + 1}–${Math.min(offset + pageSize, matches.length)} of ${matches.length} exercises`
      : 'No exercises match your search.'}</p>
    <ul className="library-results">{matches.slice(offset, offset + pageSize).map(exercise => {
      const destination: Destination = { view: 'Training', section: 'library', exercise: exercise.id };
      return <li key={exercise.id}><a className="feature-shortcut" id={'exercise-result-' + exercise.id}
        href={destinationHref(destination)} onClick={event => openExercise(event, destination)}>
        <span>{exercise.name}</span><small>{exercise.equipment} · {exercise.type}</small>
        <ExerciseHashtags exercise={exercise} />
      </a></li>;
    })}</ul>
    {pages > 1 && <nav className="exercise-pages" aria-label="Exercise result pages">
      <button className="goal-add" type="button" disabled={displayedPage <= 1} onClick={() => setPage(displayedPage - 1)}>Previous</button>
      <span>Page {displayedPage} of {pages}</span>
      <button className="goal-add" type="button" disabled={displayedPage >= pages} onClick={() => setPage(displayedPage + 1)}>Next</button>
    </nav>}
    <p className="exercise-status"><a href={catalog.metadata.source} target="_blank" rel="noreferrer">
      TalktoFit 3D Exercises {catalog.metadata.version} · {catalog.metadata.license}</a></p>
    </div>
  </>;
}

export default function ExerciseLibrary(props: LibraryView) {
  const { catalog, failed, retry } = useExerciseCatalog(true);

  return <section className="card exercise-library" aria-label={props.selected ? 'Exercise details' : 'Exercise library'}>
    {catalog && <Catalog catalog={catalog} {...props} />}
    {!catalog && !failed && <p role="status">Loading exercises…</p>}
    {failed && <p role="status">Could not load the exercise library.{' '}
      <button className="goal-add" type="button" onClick={retry}>Retry</button>
    </p>}
  </section>;
}
