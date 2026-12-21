import { hasScheduledDance, weekdays, type DancePlan } from './journal';
import type { PersonalEvent } from './PersonalEvents';

export function workoutCommitments(day: string, today: string, events: PersonalEvent[], dancePlan: DancePlan) {
  const commitments = events.filter(event => event.day === day).map(({ id, name }) => ({ id, name }));
  const date = new Date(day + 'T12:00:00');
  const weekday = weekdays[(date.getDay() + 6) % 7];
  if (weekday && hasScheduledDance(day, today, weekday, dancePlan)) commitments.unshift({ id: 'folk-dance', name: 'Folk dance' });
  return commitments;
}

export default function WorkoutCommitments({ commitments }: { commitments: ReturnType<typeof workoutCommitments> }) {
  if (!commitments.length) return null;
  return <div className="workout-commitments">
    <p>Already on this date</p>
    <ul aria-label="Existing commitments">
      {commitments.map(commitment => <li key={commitment.id}>{commitment.name}</li>)}
    </ul>
  </div>;
}
