import { sports } from '../journal';

type Props = {
  sport: string;
  onSportChange: (sport: string) => void;
  onSubmit: () => void;
  planned?: boolean;
  onCancel?: () => void;
};

export default function WorkoutLogForm({ sport, onSportChange, onSubmit, planned, onCancel }: Props) {
  return <form className={onCancel ? 'workout-log-dialog-form' : 'training-form'}
    onSubmit={event => { event.preventDefault(); onSubmit(); }}>
    <label>Training type<select autoFocus={!!onCancel} value={sport} onChange={event => onSportChange(event.target.value)}>
      {sports.map(name => <option key={name}>{name}</option>)}
    </select></label>
    {onCancel && <div className="weight-actions">
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary">Log session</button>
    </div>}
    {!onCancel && <button type="submit" className="primary">{planned ? 'Schedule workout' : 'Log session'}</button>}
  </form>;
}
