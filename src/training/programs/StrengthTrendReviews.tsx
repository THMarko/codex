import { useMemo } from 'react';
import { strengthTrendReviews, type StrengthTrendReview } from '../../../packages/engine-core/src/strengthProgression';
import type { useGymWorkout } from './GymWorkout';
import { useGymModeSettings } from './GymModeSettings';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';

function suggestedChange(review: StrengthTrendReview) {
  const { baseline } = review;
  if (review.kind === 'deload') {
    return `For your next training week, consider ${review.nextSets} working sets per session instead of ${baseline.sets} for this exercise. Keep the load at or below your recent level and adjust as needed.`;
  }
  if (review.kind === 'progress-load') {
    return `For the next workout, consider the smallest available increase up to ${review.maxIncreaseKg} kg and start at ${baseline.minimum} reps per set. Keep the current load if the available jump is larger.`;
  }
  if (review.kind === 'optimization') return 'Review your exercise setup and accessories before increasing load. If you change an accessory, keep the same number of working sets.';
  return `At the same setup, consider moving the upper rep target from ${baseline.maximum} to ${review.nextMaximum}. Keep the same number of working sets.`;
}

export function StrengthTrendReviews({ workout, timeZone, onInspect }: {
  workout: ReturnType<typeof useGymWorkout>;
  timeZone: string;
  onInspect: (workoutId: string) => void;
}) {
  const { progressiveOverload, deload, exerciseOptimization, strengthGoals } = useGymModeSettings();
  const { catalog } = useExerciseCatalog(exerciseOptimization);
  const workspace = useStrengthWorkspace();
  const { history, pendingByWorkout } = workout;
  const reviews = useMemo(() => strengthTrendReviews(
    history.filter(item => !pendingByWorkout[item.draft.id]).map(item => item.draft),
    { cutoff: new Date().toISOString(), timeZone, progression: progressiveOverload, deload, optimization: exerciseOptimization },
  ), [progressiveOverload, deload, exerciseOptimization, history, pendingByWorkout, timeZone]);
  if (!progressiveOverload && !deload && !exerciseOptimization) return null;
  const catalogItems = [...(catalog?.exercises ?? []), ...workspace.exercises];
  return <section className="card" aria-labelledby="strength-insights">
    <h2 id="strength-insights">Strength insights</h2>
    {!reviews.length && <p>No recent set of comparable workouts supports a change yet.</p>}
    {reviews.map(review => {
      const { baseline } = review;
      const source = review.kind === 'optimization' ? catalogItems.find(item => item.id === review.exerciseId) : undefined;
      const savedAccessories = source ? strengthGoals.exercises.find(goal => goal.exerciseId === source.id)?.accessories ?? [] : [];
      const equipment = new Set(['Bodyweight', ...(workspace.settings.enabled ? workspace.currentGym?.equipment.map(item => item.type) ?? [] : [])]);
      const accessory = source && catalogItems.filter(item => item.id !== source.id && equipment.has(item.equipment)
        && item.type !== 'Mobility' && item.primaryMuscles[0] === source.primaryMuscles[0])
        .sort((a, b) => Number(savedAccessories.includes(b.id)) - Number(savedAccessories.includes(a.id)) || a.name.localeCompare(b.name))[0];
      return <details key={review.id} className="gym-set-options">
        <summary>{review.exercise} · {review.kind === 'deload' ? 'Review a lighter week'
          : review.kind === 'optimization' ? 'Review accessories' : 'Review progression'}</summary>
        <p>Recent working sets{review.gymName ? ' at ' + review.gymName : ''} · {baseline.sets} × {baseline.minimum}
          {baseline.maximum === baseline.minimum ? '' : '–' + baseline.maximum} reps
          {baseline.loadKg === undefined ? ' · Bodyweight' : ' · ' + baseline.loadKg + ' kg logged'}</p>
        <p>{review.kind === 'deload'
          ? 'Two sessions fell below the target and both check-ins reported fatigue, soreness or low energy. The two earlier sessions met the target.'
          : review.kind === 'optimization'
            ? 'The lowest working-set rep count held steady across four comparable workouts, below the upper target.'
            : 'Every working set reached the upper rep target in three separate sessions with the same recorded setup.'}</p>
        <p>{suggestedChange(review)}</p>
        {accessory && <p>Accessory to consider · {accessory.name} · {accessory.equipment}</p>}
        <ul className="session-list">
          {review.evidence.map(entry => <li key={entry.date}>
            <div className="session-copy"><strong>{entry.date}</strong><small>Lowest working set · {entry.observedMinimum} reps
              {entry.fatigue ? ' · Lower readiness reported' : ''}</small></div>
            <button type="button" className="goal-add" onClick={() => onInspect(entry.workoutId)}>Details</button>
          </li>)}
        </ul>
      </details>;
    })}
  </section>;
}
