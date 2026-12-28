import { useEffect, useState } from 'react';
import type { ProgramVersion, StrengthRotation } from '../../../packages/user-sync/src/strengthProgram';
import { freestyleWorkoutTitle, gymCheckInFields, type GymCheckIn, type GymWorkout, type GymWorkoutSource } from '../../../packages/user-sync/src/workoutSession';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { useGymModeSettings } from './GymModeSettings';
import { useGymTemplates } from './gymTemplates';
import { cachedGymPrograms, cacheGymPrograms, readPrograms, readRotation } from './programApi';

export type GymStartSelection = {
  planned?: StrengthRotation;
  source?: GymWorkoutSource;
  options: { gym: GymWorkout['gym']; checkIn?: GymCheckIn };
};

const labels = { energy: 'Energy', soreness: 'Muscle soreness', fatigue: 'Fatigue' };

export function GymStart({ owner, busy, onStart }: {
  owner: string; busy: boolean; onStart: (selection: GymStartSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rotation, setRotation] = useState<StrengthRotation | null>(() => cachedGymPrograms(owner).rotation);
  const [versions, setVersions] = useState<ProgramVersion[]>(() => cachedGymPrograms(owner).versions);
  const [notice, setNotice] = useState('');
  const [choice, setChoice] = useState('');
  const [gymId, setGymId] = useState<string>();
  const [checkIn, setCheckIn] = useState<GymCheckIn>({});
  const { gyms, settings, currentGym } = useStrengthWorkspace();
  const preferences = useGymModeSettings();
  const templates = useGymTemplates();
  const alternate = versions.flatMap(version => version.draft.days.map(day => ({ version, day,
    key: version.programId + '/' + day.id })));
  const selected = choice || (rotation ? 'planned' : 'freestyle');
  const selectedGymId = gymId ?? currentGym?.id ?? '';
  const selectedGym = settings.enabled ? gyms.find(gym => gym.id === selectedGymId && !gym.archived) : undefined;

  useEffect(() => {
    if (!open) return;
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]);
    if (!navigator.onLine) { setNotice('Using programs saved on this device.'); return; }
    setNotice('');
    void Promise.allSettled([readRotation(owner, signal), readPrograms(owner, signal)]).then(([plan, programs]) => {
      if (lifetime.signal.aborted) return;
      if (plan.status === 'fulfilled') setRotation(plan.value);
      if (programs.status === 'fulfilled') setVersions(programs.value);
      cacheGymPrograms(owner, plan.status === 'fulfilled' ? plan.value : undefined,
        programs.status === 'fulfilled' ? programs.value : undefined);
      if (plan.status === 'rejected' || programs.status === 'rejected') setNotice('Using available programs saved on this device.');
    });
    return () => lifetime.abort();
  }, [open, owner]);

  function begin() {
    const gym = selectedGym ? { id: selectedGym.id, name: selectedGym.name,
      equipment: [...new Set(selectedGym.equipment.map(item => item.type))], complete: selectedGym.complete } : null;
    const answers: GymCheckIn = {};
    if (preferences.checkIn) for (const question of preferences.questions) answers[question] = checkIn[question];
    const options = { gym, checkIn: answers };
    if (selected === 'planned' && rotation) { onStart({ planned: rotation, options }); return; }
    const program = alternate.find(item => item.key === selected);
    if (program) {
      onStart({ source: { mode: 'alternative', programId: program.version.programId, programRevision: program.version.revision,
        programName: program.version.draft.name, day: program.day }, options });
      return;
    }
    const template = templates.find(item => 'template/' + item.id === selected);
    if (template) {
      onStart({ source: { mode: 'template', templateId: template.id, templateRevision: template.revision,
        templateName: template.draft.name, day: template.draft.days[0] }, options });
      return;
    }
    if (selected === 'freestyle') onStart({ options });
  }

  return <div className="gym-start">
    <div className="strength-actions">
      <button type="button" className="goal-add" aria-expanded={open} onClick={() => setOpen(current => !current)}>
        {open ? 'Close workout options' : 'Choose workout'}
      </button>
    </div>
    {open && <div className="gym-start-options">
      <label>Workout<select value={selected} disabled={busy} onChange={event => setChoice(event.currentTarget.value)}>
        {rotation && <option value="planned">Planned workout · {rotation.program.draft.days.find(day => day.id === rotation.nextDayId)?.name}</option>}
        <option value="freestyle">{freestyleWorkoutTitle}</option>
        {alternate.length > 0 && <optgroup label="Alternative program days">{alternate.map(item => <option key={item.key} value={item.key}>
          {item.version.draft.name} · {item.day.name}
        </option>)}</optgroup>}
        {templates.length > 0 && <optgroup label="Saved templates">{templates.map(item => <option key={item.id} value={'template/' + item.id}>
          {item.draft.name}
        </option>)}</optgroup>}
      </select></label>
      {settings.enabled && <label>Gym<select value={selectedGymId} disabled={busy} onChange={event => setGymId(event.currentTarget.value)}>
        <option value="">Gym unspecified</option>
        {gyms.filter(gym => !gym.archived).map(gym => <option key={gym.id} value={gym.id}>{gym.name}</option>)}
      </select></label>}
      {preferences.checkIn && preferences.questions.length > 0 && <fieldset>
        <legend>Optional check-in</legend>
        {gymCheckInFields.filter(field => preferences.questions.includes(field)).map(field => <label key={field}>{labels[field]}
          <select value={checkIn[field] ?? ''} disabled={busy} onChange={event => {
            const value = event.currentTarget.value;
            setCheckIn(current => ({ ...current, [field]: value ? Number(value) : undefined }));
          }}>
            <option value="">Skip</option><option value="1">1 · Low</option><option value="2">2</option><option value="3">3</option>
            <option value="4">4</option><option value="5">5 · High</option>
          </select>
        </label>)}
        {((checkIn.energy ?? 5) <= 2 || (checkIn.soreness ?? 0) >= 4 || (checkIn.fatigue ?? 0) >= 4)
          && <p>Consider an easier start today and adjust as you go.</p>}
      </fieldset>}
      {notice && <p role="status">{notice}</p>}
      <button type="button" className="goal-add" disabled={busy} onClick={begin}>{busy ? 'Saving workout…' : 'Start selected workout'}</button>
    </div>}
  </div>;
}
