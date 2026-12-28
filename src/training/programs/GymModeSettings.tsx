import { useEffect, useState } from 'react';
import { gymCheckInFields as checkInFields } from '../../../packages/user-sync/src/workoutSession';
import { gymModeSettingsKey } from '../../../packages/user-sync/src/contract';
import { userStorage, userStorageChanged } from '../../sync/storage';

export type GymModeSettings = {
  checkIn: boolean;
  questions: typeof checkInFields[number][];
  restTimer: boolean;
  smartRest: boolean;
  previousPerformance: boolean;
  smartSets: boolean;
  liveAdjustments: boolean;
  progressiveOverload: boolean;
  deload: boolean;
  sound: boolean;
  haptics: boolean;
  keepAwake: boolean;
};

const defaults: GymModeSettings = {
  checkIn: false, questions: [...checkInFields], restTimer: true, smartRest: false,
  previousPerformance: true, smartSets: false, liveAdjustments: false,
  progressiveOverload: false, deload: false,
  sound: false, haptics: false, keepAwake: false,
};

export function readGymModeSettings(): GymModeSettings {
  try {
    const saved = JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? 'null') as Partial<GymModeSettings> | null;
    return {
      checkIn: saved?.checkIn === true,
      questions: checkInFields.filter(question => (Array.isArray(saved?.questions) ? saved.questions : checkInFields).includes(question)),
      restTimer: saved?.restTimer !== false, smartRest: saved?.smartRest === true,
      previousPerformance: saved?.previousPerformance !== false,
      smartSets: saved?.smartSets === true, liveAdjustments: saved?.liveAdjustments === true,
      progressiveOverload: saved?.progressiveOverload === true, deload: saved?.deload === true,
      sound: saved?.sound === true, haptics: saved?.haptics === true, keepAwake: saved?.keepAwake === true,
    };
  } catch { return defaults; }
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
  ['smartSets', 'Smart weight and rep recommendations'],
  ['liveAdjustments', 'Live workout adjustments'],
  ['progressiveOverload', 'Progressive overload recommendations'],
  ['deload', 'Deload recommendations'],
  ['smartRest', 'Smart rest recommendations'],
  ['sound', 'Rest completion sound'],
  ['haptics', 'Haptic feedback'],
  ['keepAwake', 'Keep screen awake during a workout'],
] as const;

export function GymModeSettingsForm() {
  const settings = useGymModeSettings();
  const [error, setError] = useState(false);
  function save(next: GymModeSettings) {
    try { userStorage.setItem(gymModeSettingsKey, JSON.stringify(next)); setError(false); }
    catch { setError(true); }
  }
  return <details className="gym-settings">
    <summary>Gym Mode</summary>
    {toggles.map(([key, label]) => <label className="gym-exercise-complete" key={key}>
      <input type="checkbox" checked={settings[key]}
        aria-describedby={key === 'liveAdjustments' ? 'gym-live-dependency' : undefined}
        onChange={event => save({ ...settings, [key]: event.currentTarget.checked })} />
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
