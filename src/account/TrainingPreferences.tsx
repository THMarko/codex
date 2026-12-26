import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  emptyTrainingPreferences, enginePresets, gymExperience, preferenceFocus, preferenceSports, readTrainingPreferences,
  type TrainingPreferences,
} from '../../packages/user-sync/src/trainingPreferences';
import { closeGlassDialog, GlassCheck, GlassDialog, openGlassDialog } from '../ui/Glass';
import { TodayLayoutEditor } from '../ui/TodayDashboard';
import type { AccountArea } from './AccountGate';

export function TrainingPreferencesForm({ account, firstRun = false, onSaved }: {
  account: AccountArea; firstRun?: boolean; onSaved?: () => void;
}) {
  const value = account.trainingPreferences ?? emptyTrainingPreferences;
  const id = useId();
  const [experience, setExperience] = useState(value.experience ?? '');
  const suggested = experience === 'Experienced' ? 'Adaptive' : experience === 'Some experience' ? 'Assisted' : 'Manual';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const preferences = readTrainingPreferences({ sports: form.getAll('sports'), focus: form.get('focus') || null,
      experience: form.get('experience') || null, preset: form.get('preset') || null });
    if (preferences && await account.updateTrainingPreferences(preferences)) onSaved?.();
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
    <button type="submit" className="primary" disabled={!account.canSavePreferences}>{firstRun ? 'Continue' : 'Save training preferences'}</button>
  </form>;
}

export function FirstRun({ account, active, compact }: { account: AccountArea; active: boolean; compact: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const shown = useRef(false);
  const [showLayout, setShowLayout] = useState(false);

  useLayoutEffect(() => {
    if (active && !shown.current && account.canSavePreferences && account.trainingPreferences === null) {
      shown.current = true;
      openGlassDialog(dialog.current);
    }
  }, [active, account.canSavePreferences, account.trainingPreferences]);

  function finish() {
    void closeGlassDialog(dialog.current);
  }

  return <GlassDialog ref={dialog} className="weight-dialog first-run" aria-labelledby="welcome-title">
    <h2 id="welcome-title">{showLayout ? 'Arrange Today' : 'Welcome to FORTH'}</h2>
    {showLayout ? <>
      {compact && <TodayLayoutEditor />}
      <div className="weight-actions"><button type="button" className="primary" onClick={finish}>Go to Today</button></div>
    </> : <>
      <TrainingPreferencesForm account={account} firstRun onSaved={() => { if (compact) setShowLayout(true); else finish(); }} />
      <div className="weight-actions">
        <button type="button" onClick={() => void account.updateTrainingPreferences(emptyTrainingPreferences).then(saved => {
          if (saved) finish();
        })} disabled={!account.canSavePreferences}>Skip setup</button>
        <button type="button" onClick={finish}>Later</button>
      </div>
      <div className="settings-state">{account.status}</div>
    </>}
  </GlassDialog>;
}
