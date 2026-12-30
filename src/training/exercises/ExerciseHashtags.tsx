import { normalizeExerciseSearch, type Exercise } from './catalog';
import { exerciseHungarianName, exerciseMuscleHashtags, hashtag, quickMuscleHashtags } from './hungarianExerciseTags';
import './exercise-hashtags.css';

export function ExerciseHashtags({ exercise }: { exercise: Exercise }) {
  const tags = [...new Set([exerciseHungarianName(exercise), ...exerciseMuscleHashtags(exercise)].map(hashtag))];
  return <span className="exercise-hashtags" lang="hu">
    {tags.filter(tag => tag.length > 1).map(tag => <span key={tag}>{tag}</span>)}
  </span>;
}

export function MuscleHashtagFilters({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  const selected = normalizeExerciseSearch(query);
  return <div className="exercise-hashtags exercise-hashtag-filters" role="group" aria-label="Search by primary muscle">
    {quickMuscleHashtags.map(label => {
      const active = selected === normalizeExerciseSearch(label);
      return <button type="button" key={label} aria-pressed={active} onClick={() => onChange(active ? '' : hashtag(label))} lang="hu">
        {hashtag(label)}
      </button>;
    })}
  </div>;
}
