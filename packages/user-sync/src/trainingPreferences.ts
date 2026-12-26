export const preferenceSports = ['Strength', 'Running', 'Walking & hiking', 'Cycling', 'Swimming', 'Mobility'] as const;
export const preferenceFocus = ['Build strength', 'Build muscle', 'Improve endurance', 'Stay active'] as const;
export const gymExperience = ['New to the gym', 'Some experience', 'Experienced'] as const;
export const enginePresets = ['Manual', 'Assisted', 'Adaptive'] as const;

export type TrainingPreferences = {
  sports: (typeof preferenceSports[number])[];
  focus: typeof preferenceFocus[number] | null;
  experience: typeof gymExperience[number] | null;
  preset: typeof enginePresets[number] | null;
};

export const emptyTrainingPreferences: TrainingPreferences = { sports: [], focus: null, experience: null, preset: null };

function choice<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && options.some(option => option === value);
}

export function readTrainingPreferences(value: unknown): TrainingPreferences | null {
  if (!value || typeof value !== 'object') return null;
  const { sports, focus, experience, preset } = value as Partial<TrainingPreferences>;
  if (!Array.isArray(sports) || sports.length > preferenceSports.length || new Set(sports).size !== sports.length
    || !sports.every(sport => choice(preferenceSports, sport)) || (focus !== null && !choice(preferenceFocus, focus))
    || (experience !== null && !choice(gymExperience, experience)) || (preset !== null && !choice(enginePresets, preset))) return null;
  return { sports, focus, experience, preset };
}
