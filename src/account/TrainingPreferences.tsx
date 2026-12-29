import { useId, useState, type FormEvent } from 'react';
import {
  emptyTrainingPreferences, enginePresets, gymExperience, preferenceFocus, preferenceSports, readTrainingPreferences,
  type TrainingPreferences,
} from '../../packages/user-sync/src/trainingPreferences';
import { GlassCheck } from '../ui/Glass';
import type { AccountArea } from './AccountGate';

export function TrainingPreferencesForm({ account }: { account: AccountArea }) {
  const value = account.trainingPreferences ?? emptyTrainingPreferences;
  const id = useId();
  const [experience, setExperience] = useState(value.experience ?? '');
  const suggested = experience === 'Experienced' ? 'Adaptive' : experience === 'Some experience' ? 'Assisted' : 'Manual';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const preferences = readTrainingPreferences({ sports: form.getAll('sports'), focus: form.get('focus') || null,
      experience: form.get('experience') || null, preset: form.get('preset') || null });
    if (preferences) await account.updateTrainingPreferences(preferences);
  }

  return <form className="training-preferences" onSubmit={submit}>
    <fieldset className="preference-sports">
      <legend>Sports you enjoy</legend>
      {preferenceSports.map(sport => <label key={sport}>
        <GlassCheck name="sports" value={sport} defaultChecked={value.sports.includes(sport)} />{sport}
      </label>)}
    </fieldset>
    <div>
      <label htmlFor={id + '-focus'}>Training focus</label>
      <select id={id + '-focus'} name="focus" defaultValue={value.focus ?? ''}>
        <option value="">No preference</option>{preferenceFocus.map(focus => <option key={focus}>{focus}</option>)}
      </select>
    </div>
    <div>
      <label htmlFor={id + '-experience'}>Gym experience</label>
      <select id={id + '-experience'} name="experience" value={experience} onChange={event => setExperience(event.target.value)}>
        <option value="">No preference</option>{gymExperience.map(level => <option key={level}>{level}</option>)}
      </select>
    </div>
    <div>
      <label htmlFor={id + '-preset'}>Preferred Engine preset</label>
      <select id={id + '-preset'} name="preset" defaultValue={value.preset ?? ''}>
        <option value="">No preference</option>{enginePresets.map(preset => <option key={preset}>{preset}</option>)}
      </select>
    </div>
    <p>FORTH suggests {suggested} for your experience level and saves your preference for strength planning.</p>
    <button type="submit" className="primary" disabled={!account.canSavePreferences}>Save training preferences</button>
  </form>;
}

export function FirstRun({ owner }: { owner: string }) {
  const key = 'forth.welcome.v1.' + owner;
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(key) === '1'; }
    catch { return false; }
  });
  if (dismissed) return null;
  return <section className="card forth-welcome" aria-label="Welcome to FORTH">
    <div><h2>Welcome to FORTH</h2><p>You can start a workout right from Today.</p></div>
    <button type="button" className="goal-add" onClick={() => {
      try { localStorage.setItem(key, '1'); } catch { /* Dismiss for this visit. */ }
      setDismissed(true);
    }}>Got it</button>
  </section>;
}
