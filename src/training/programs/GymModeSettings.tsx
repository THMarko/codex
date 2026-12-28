import { useEffect, useState } from 'react';
import { gymCheckInFields as checkInFields } from '../../../packages/user-sync/src/workoutSession';
import { gymModeSettingsKey } from '../../../packages/user-sync/src/contract';
import { userStorage, userStorageChanged } from '../../sync/storage';
import { engineFeatureLabels, engineFeatures, featuresForPreset, parseStrengthGoalProfile, readStrengthEnginePreferences,
  strengthEnginePresets, type StrengthEnginePreferences, type StrengthEnginePreset, type StrengthGoalProfile } from '../../../packages/user-sync/src/strengthEnginePreferences';

export type GymModeSettings = StrengthEnginePreferences & {
  checkIn: boolean;
  questions: typeof checkInFields[number][];
  restTimer: boolean;
  previousPerformance: boolean;
  strengthGoals: StrengthGoalProfile;
  skippedRotation?: string;
  sound: boolean;
  haptics: boolean;
  keepAwake: boolean;
};

const defaults: GymModeSettings = {
  ...readStrengthEnginePreferences(null),
  checkIn: false, questions: [...checkInFields], restTimer: true,
  previousPerformance: true, strengthGoals: { general: [], exercises: [] },
  sound: false, haptics: false, keepAwake: false,
};

export function readGymModeSettings(): GymModeSettings {
  try {
    const saved = JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? 'null') as Partial<GymModeSettings> | null;
    let strengthGoals = defaults.strengthGoals;
    try { strengthGoals = parseStrengthGoalProfile(saved?.strengthGoals); } catch { /* Keep reading timer and Engine preferences. */ }
    return {
      ...readStrengthEnginePreferences(saved), strengthGoals,
      ...(typeof saved?.skippedRotation === 'string' ? { skippedRotation: saved.skippedRotation } : {}),
      checkIn: saved?.checkIn === true,
      questions: checkInFields.filter(question => (Array.isArray(saved?.questions) ? saved.questions : checkInFields).includes(question)),
      restTimer: saved?.restTimer !== false,
      previousPerformance: saved?.previousPerformance !== false,
      sound: saved?.sound === true, haptics: saved?.haptics === true, keepAwake: saved?.keepAwake === true,
    };
  } catch { return defaults; }
}

export function saveGymModeSettings(next: Partial<GymModeSettings>) {
  userStorage.setItem(gymModeSettingsKey, JSON.stringify({ ...readGymModeSettings(), ...next }));
}

export function useGymModeSettings() {
  const [settings, setSettings] = useState(readGymModeSettings);
  useEffect(() => {
    const update = () => setSettings(readGymModeSettings());
    window.addEventListener(userStorageChanged, update);
    update();
    return () => window.removeEventListener(userStorageChanged, update);
  }, []);
  return settings;
}

const toggles = [
  ['checkIn', 'Pre-workout check-in'],
  ['restTimer', 'Rest timer'],
  ['previousPerformance', 'Previous performance'],
  ['sound', 'Rest completion sound'],
  ['haptics', 'Haptic feedback'],
  ['keepAwake', 'Keep screen awake during a workout'],
] as const;

export function GymModeSettingsForm() {
  const settings = useGymModeSettings();
  const [error, setError] = useState(false);
  const [preset, setPreset] = useState<StrengthEnginePreset | null>(null);
  const [autoConsent, setAutoConsent] = useState(false);
  function save(next: Partial<GymModeSettings>) {
    try { saveGymModeSettings(next); setError(false); }
    catch { setError(true); }
  }
  const presetFeatures = preset && featuresForPreset(preset);
  return <details className="gym-settings">
    <summary>Gym Mode</summary>
    <fieldset>
      <legend>Engine preferences</legend>
      <p>Current preset · {settings.enginePreset}{engineFeatures.some(key => settings[key] !== featuresForPreset(settings.enginePreset)[key]) ? ' · Customized' : ''}</p>
      <label>Review a preset<select value={preset ?? ''} onChange={event => {
        setPreset(strengthEnginePresets.find(item => item === event.currentTarget.value) ?? null);
        setAutoConsent(false);
      }}><option value="">Choose preset</option>{strengthEnginePresets.map(item => <option key={item}>{item}</option>)}</select></label>
      <button type="button" className="goal-add" onClick={() => { setPreset(settings.enginePreset); setAutoConsent(false); }}>Reset to preset</button>
      {preset && presetFeatures && <div aria-label="Preset review">
        <p>{preset === 'Manual' ? 'You control changes to your program and rotation.'
          : preset === 'Assisted' ? 'The Engine proposes changes for your approval.'
          : 'You can allow an automatic rotation advance after a confirmed match to the next workout.'}</p>
        <ul>{engineFeatures.filter(key => settings[key] !== presetFeatures[key]).map(key => <li key={key}>
          {engineFeatureLabels[key]} · {presetFeatures[key] ? 'On' : 'Off'}
        </li>)}</ul>
        {preset === 'Adaptive' && <label className="gym-exercise-complete"><input type="checkbox" checked={autoConsent}
          onChange={event => setAutoConsent(event.currentTarget.checked)} />Allow automatic advance after a verified match</label>}
        <button type="button" className="goal-add" onClick={() => {
          save({ ...presetFeatures, enginePreset: preset, policyVersion: 1, autoRotation: preset === 'Adaptive' && autoConsent });
          setPreset(null);
        }}>Apply preset</button>
        <button type="button" className="goal-add" onClick={() => setPreset(null)}>Cancel preset review</button>
      </div>}
      {engineFeatures.map(key => <label className="gym-exercise-complete" key={key}>
        <input type="checkbox" checked={settings[key]} aria-describedby={key === 'liveAdjustments' ? 'gym-live-dependency' : undefined}
          onChange={event => save({ [key]: event.currentTarget.checked })} />{engineFeatureLabels[key]}
      </label>)}
      {settings.enginePreset === 'Adaptive' && <label className="gym-exercise-complete">
        <input type="checkbox" checked={settings.autoRotation} onChange={event => save({ autoRotation: event.currentTarget.checked })} />
        Allow automatic advance after a verified match
      </label>}
    </fieldset>
    {toggles.map(([key, label]) => <label className="gym-exercise-complete" key={key}>
      <input type="checkbox" checked={settings[key]}
        onChange={event => save({ [key]: event.currentTarget.checked })} />
      {label}
    </label>)}
    <p id="gym-live-dependency">Live adjustments use smart weight and rep recommendations. Turn both on to get suggestions for the next set.</p>
    {(settings.progressiveOverload || settings.deload) && <p>Review suggestions from your logged workouts in Progress.</p>}
    {settings.smartRest && !settings.restTimer && <p>Turn on the rest timer to use smart rest recommendations.</p>}
    {settings.checkIn && <fieldset>
      <legend>Check-in questions</legend>
      {checkInFields.map(field => <label className="gym-exercise-complete" key={field}>
        <input type="checkbox" checked={settings.questions.includes(field)}
          onChange={event => save({ ...settings, questions: event.currentTarget.checked
            ? [...settings.questions, field] : settings.questions.filter(question => question !== field) })} />
        {field[0].toUpperCase() + field.slice(1)}
      </label>)}
    </fieldset>}
    {(settings.sound || settings.haptics || settings.keepAwake) && <p>Device cues work in supported browsers while Gym Mode is open.</p>}
    {error && <p role="alert">Gym Mode settings could not be saved.</p>}
  </details>;
}
