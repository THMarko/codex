import { useState, type FormEvent } from 'react';
import { muscleLabels } from './muscleMap';
import { exerciseEquipment, exerciseTypes, measurements, readStrengthWorkspace, saveCustomExercise,
  type CustomExercise } from './strengthWorkspace';

export default function CustomExerciseEditor({ exercise, onClose, onSave }: {
  exercise?: CustomExercise;
  onClose: () => void;
  onSave: (exercise: CustomExercise) => void;
}) {
  const [error, setError] = useState('');
  const [original] = useState(exercise);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const current = exercise && readStrengthWorkspace().exercises.find(item => item.id === exercise.id);
    if (original && JSON.stringify(current) !== JSON.stringify(original)) {
      setError('This exercise changed elsewhere. Close and reopen it to edit the latest version.');
      return;
    }
    try {
      const saved = saveCustomExercise(exercise?.id.slice('custom:'.length) ?? crypto.randomUUID(), {
        name: form.get('name'), hungarianName: form.get('hungarianName'), primary: form.get('primary'), secondary: form.getAll('secondary'),
        equipment: form.get('equipment'), type: form.get('type'), measurement: form.get('measurement'),
        instructions: form.get('instructions'), archived: form.has('archived'),
      });
      onSave(saved);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save this exercise.');
    }
  }

  return <form className="strength-editor" aria-label={exercise ? 'Edit custom exercise' : 'Add custom exercise'} onSubmit={save}>
    <label>Exercise name<input name="name" required maxLength={80} defaultValue={exercise?.name} /></label>
    <label>Hungarian name for search (optional)<input name="hungarianName" lang="hu" maxLength={80}
      defaultValue={exercise?.hungarianName} /></label>
    <div className="strength-editor-grid">
      <label>Primary muscle<select name="primary" required defaultValue={exercise?.primaryMuscles[0] ?? ''}>
        <option value="" disabled>Choose a muscle</option>
        {Object.entries(muscleLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Equipment<select name="equipment" defaultValue={exercise?.equipment ?? 'Bodyweight'}>
        {exerciseEquipment.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>Training type<select name="type" defaultValue={exercise?.type ?? 'Strength'}>
        {exerciseTypes.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>Measurement<select name="measurement" defaultValue={exercise?.measurement ?? 'Reps'}>
        {measurements.map(value => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    <details>
      <summary>Secondary muscles (optional)</summary>
      <fieldset className="strength-checklist" aria-label="Secondary muscles">
        {Object.entries(muscleLabels).map(([id, name]) => <label key={id}>
          <input type="checkbox" name="secondary" value={id} defaultChecked={exercise?.secondaryMuscles.includes(id)} />{name}
        </label>)}
      </fieldset>
    </details>
    <label>Instructions (optional)<textarea name="instructions" maxLength={1200} rows={3}
      defaultValue={exercise?.instructions.join('\n')} /></label>
    {exercise && <label className="strength-check"><input type="checkbox" name="archived" defaultChecked={exercise.archived} />Archived</label>}
    {error && <p role="alert">{error}</p>}
    <div className="strength-actions">
      <button type="submit" className="goal-add">Save exercise</button>
      <button type="button" className="goal-add" onClick={onClose}>Cancel</button>
    </div>
  </form>;
}
