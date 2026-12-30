import { useEffect, useState } from 'react';
import { gymCheckInFields as checkInFields } from '../../../packages/user-sync/src/workoutSession';
import { gymModeSettingsKey } from '../../../packages/user-sync/src/contract';
import { userStorage, userStorageChanged } from '../../sync/storage';
import { GymEnginePreferences } from './GymEnginePreferences';
import { gymEngineEnabled } from './gymEngineBridge';

type GymModeSettings = {
  checkIn: boolean;
  questions: typeof checkInFields[number][];
  restTimer: boolean;
  smartRest: boolean;
  sound: boolean;
  haptics: boolean;
  keepAwake: boolean;
};

const defaults: GymModeSettings = {
  checkIn: false, questions: [...checkInFields], restTimer: true, smartRest: false,
  sound: false, haptics: false, keepAwake: false,
};

export function readGymModeSettings(): GymModeSettings {
  try {
    const saved = JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? 'null') as Partial<GymModeSettings> | null;
    return {
      checkIn: saved?.checkIn === true,
      questions: checkInFields.filter(question => (Array.isArray(saved?.questions) ? saved.questions : checkInFields).includes(question)),
      restTimer: saved?.restTimer !== false, smartRest: saved?.smartRest === true,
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
  ['restTimer', 'Rest timer'],
  ['checkIn', 'Pre-workout check-in'],
  ['smartRest', 'Smart rest estimates'],
] as const;

export function GymModeSettingsForm() {
  const settings = useGymModeSettings();
  const [error, setError] = useState(false);
  function save(next: GymModeSettings) {
    try {
      const stored = JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? '{}') ?? {};
      userStorage.setItem(gymModeSettingsKey, JSON.stringify({ ...stored, ...next }));
      setError(false);
    }
    catch { setError(true); }
  }
  return <div className="gym-settings">
    {gymEngineEnabled && <GymEnginePreferences />}
    {toggles.map(([key, label]) => <label className="gym-exercise-complete" key={key}>
      <input type="checkbox" checked={settings[key]} onChange={event => save({ ...settings, [key]: event.currentTarget.checked })} />
      {label}
    </label>)}
    {error && <p role="alert">Gym Mode settings could not be saved.</p>}
  </div>;
}
