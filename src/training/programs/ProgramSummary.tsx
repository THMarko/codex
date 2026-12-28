import type { PlannedExercise, PlannedSets, ProgramDraft } from '../../../packages/user-sync/src/strengthProgram';

function setTarget(exercise: PlannedExercise, group: PlannedSets) {
  const target = exercise.measurement === 'Duration' ? group.minimum + ' sec' : exercise.measurement === 'Distance'
    ? group.minimum + ' m' : (group.maximum !== undefined && group.maximum !== group.minimum
      ? group.minimum + '–' + group.maximum : group.minimum) + ' reps';
  const load = group.loadKg === undefined ? '' : ' · ' + group.loadKg + ' kg' +
    (exercise.measurement === 'Assistance + reps' ? ' assistance' : '');
  return `${group.count} × ${target}${load} · ${group.restSeconds} sec rest`;
}

export function ProgramSummary({ draft }: { draft: ProgramDraft }) {
  return <ol className="program-summary">
    {draft.days.map(day => <li key={day.id}>
      <h4>{day.name}</h4>
      <ol>
        {day.exercises.map(exercise => <li key={exercise.id}>
          <strong>{exercise.name}</strong> <small>· {exercise.equipment} · {exercise.priority}</small>
          <ul>{exercise.sets.map(group => <li key={group.id}>{group.type} · {setTarget(exercise, group)}</li>)}</ul>
        </li>)}
      </ol>
    </li>)}
  </ol>;
}
