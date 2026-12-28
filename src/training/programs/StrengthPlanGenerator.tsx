import { useState, type FormEvent } from 'react';
import { dayNumber, isoWeekday, localDate } from '../../../packages/engine-core/src/dates';
import type { FixedSession } from '../../../packages/engine-core/src/scheduler';
import type { WellnessObservation } from '../../../packages/engine-core/src/recovery';
import { generateStrengthPlan, type StrengthPlanReview } from '../../../packages/engine-core/src/strengthPlanning';
import { strengthGoals, strengthSplits, type ProgramDraft, type StrengthGoal, type StrengthSplit } from '../../../packages/user-sync/src/strengthProgram';
import type { TrainingPreferences } from '../../../packages/user-sync/src/trainingPreferences';
import type { WorkoutDraft } from '../../../packages/user-sync/src/workoutSession';
import type { ImportedWorkout, TodayEvidence } from '../../../apps/backend/src/intervals';
import { dateKeyInTimeZone, hasScheduledDance, readDancePlan, weekdays, type TrainingEntry } from '../../journal';
import { readTrainingProfile } from '../../planningProfile';
import type { ActivePlan } from '../activePlan';
import { exerciseMeasurement } from '../exercises/catalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { ProgramSummary } from './ProgramSummary';
import { useGymModeSettings } from './GymModeSettings';
import { gymPlanningWorkload } from '../../../packages/engine-core/src/strengthWorkload';

export type StrengthPlannerContext = {
  today: string;
  preferences?: TrainingPreferences | null;
  history: readonly WorkoutDraft[];
  imported: readonly ImportedWorkout[];
  wellness?: TodayEvidence;
  approved: readonly ActivePlan['sessions'][number][];
  journal: readonly TrainingEntry[];
};

const initialGoals: Record<NonNullable<TrainingPreferences['focus']>, StrengthGoal> = {
  'Build muscle': 'Build muscle', 'Build strength': 'Build strength', 'Improve endurance': 'Muscular endurance', 'Stay active': 'Athletic performance',
};

const movementLabels = {
  squat: 'knee-dominant exercise', hinge: 'hip-dominant exercise', push: 'horizontal press', pull: 'row',
  press: 'shoulder press', pulldown: 'pulldown', core: 'core exercise',
};

function workload(context: StrengthPlannerContext, gym: readonly FixedSession[]): FixedSession[] {
  const earliest = dayNumber(context.today) - 7;
  const counted = new Set(gym.filter(item => item.dose.totalS != null).map(item => item.id));
  const history = context.imported.filter(item => dayNumber(item.local_date) >= earliest
      && (!item.pairedGymSessionId || !counted.has('gym/' + item.pairedGymSessionId)))
    .flatMap(item => {
      const duration = item.elapsed_s ?? item.moving_s;
      if (duration === null || !Number.isSafeInteger(duration) || duration <= 0) return [];
      const run = item.sport === 'RUN_INDOOR' || item.sport === 'RUN_OUTDOOR';
      const long = run && (item.moving_s ?? duration) >= 3600;
      return [{ id: item.id, date: item.local_date, dose: { totalS: duration }, actual: true, run, long, demanding: long }];
    });
  const approved = context.approved.filter(item => item.status !== 'skipped' && !item.linkedActivityId && item.day >= context.today)
    .map(item => ({
      id: 'plan/' + item.id, date: item.day, dose: { totalS: item.workout?.maxSessionS ?? null },
      run: item.sport === 'RUN_OUTDOOR', demanding: item.workout?.demanding, long: item.workout?.role === 'LONG',
      lowerStrength: item.workout?.role === 'SUPPORT' && (item.workout.strengthFocus === 'LOWER' || item.workout.strengthFocus === 'FULL'),
    }));
  const manual = context.journal.filter(item => item.planned && !item.skipped && !item.cloud && !item.imported && item.day >= context.today)
    .map(item => ({ id: 'journal/' + item.id, date: item.day, dose: { totalS: null }, run: item.sport === 'Run' }));
  return [...history, ...approved, ...manual];
}

function observations(context: StrengthPlannerContext, cutoff: string): WellnessObservation[] {
  const checkIns = context.history.flatMap(workout => {
    const report = workout.gymWorkout?.checkIn;
    if (!report || workout.startedAt > cutoff ||
      (Date.parse(cutoff) - Date.parse(workout.startedAt)) > 48 * 3600_000) return [];
    const tired = (report.fatigue ?? 0) >= 4 || (report.energy ?? 5) <= 2 || (report.soreness ?? 0) >= 4;
    return [{
      day: dateKeyInTimeZone(new Date(workout.startedAt), workout.timeZone),
      measuredAt: workout.startedAt, knownAt: workout.startedAt,
      selfReport: tired ? 'TIRED' as const : 'USUAL' as const,
    }];
  });
  // The source supplies a local date, so use the start of that date for the aggregate.
  const sleep = (context.wellness?.wellness ?? []).flatMap(item => item.sleep_seconds && item.local_date <= context.today ? [{
    day: item.local_date, knownAt: cutoff, measuredAt: new Date(Math.min(Date.parse(cutoff), Date.parse(item.local_date + 'T00:00:00Z'))).toISOString(),
    sleepMinutes: item.sleep_seconds / 60,
  }] : []);
  return [...sleep, ...checkIns];
}

export function StrengthPlanGenerator({ context, close, reviewDraft }: {
  context: StrengthPlannerContext; close: () => void; reviewDraft: (draft: ProgramDraft) => void;
}) {
  const { catalog, failed, retry } = useExerciseCatalog(true);
  const { settings, currentGym, exercises: custom } = useStrengthWorkspace();
  const engine = useGymModeSettings();
  const [name, setName] = useState('FORTH Strength');
  const [split, setSplit] = useState<StrengthSplit>('Full body');
  const [primary, setPrimary] = useState<StrengthGoal>(() => engine.strengthGoals.general[0]
    ?? (context.preferences?.focus ? initialGoals[context.preferences.focus] : 'Build strength'));
  const [secondary, setSecondary] = useState<StrengthGoal[]>(() => engine.strengthGoals.general.slice(1));
  const [scope, setScope] = useState<'saved' | 'bodyweight'>(() => settings.enabled && currentGym || readSavedProfile()?.equipment.length ? 'saved' : 'bodyweight');
  const [review, setReview] = useState<StrengthPlanReview | null>(null);
  const [error, setError] = useState('');

  function readSavedProfile() {
    try { return readTrainingProfile(); } catch { return null; }
  }
  const profile = readSavedProfile();
  const confirmed = settings.enabled && currentGym ? currentGym.equipment.map(item => item.type) :
    [profile?.equipment.includes('dumbbells') && 'Dumbbell',
      profile?.equipment.includes('barbell') && profile.equipment.includes('weights') && 'Barbell']
      .filter((item): item is string => typeof item === 'string');
  const equipment = scope === 'saved' ? [...new Set(confirmed)] : [];

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog) return;
    setError('');
    try {
      const cutoff = new Date().toISOString();
      const dance = readDancePlan();
      const date = dayNumber(context.today);
      const gym = gymPlanningWorkload(context.history, { today: context.today, cutoff, importedStrength: [],
        exerciseMuscles: new Map([...catalog.exercises, ...custom].map(item => [item.id, item.primaryMuscles])),
      });
      const result = generateStrengthPlan({
        name, split, primaryGoal: primary, secondaryGoals: secondary.filter(goal => goal !== primary),
        experience: context.preferences?.experience ?? null,
        exerciseGoals: engine.strengthGoals.exercises, recoveryPlanning: engine.recoveryPlanning,
        catalog: [...catalog.exercises, ...custom].map(item => ({
          exerciseId: item.id, name: item.name, equipment: item.equipment,
          primaryMuscles: item.primaryMuscles,
          measurement: item.id === 'free-exercise-db:Plank' ? 'Duration' : exerciseMeasurement(item),
        })),
        equipment, gymId: scope === 'saved' && settings.enabled ? currentGym?.id : undefined,
        workouts: context.history,
        recovery: { localToday: context.today, cutoff, coverageComplete: false, observations: observations(context, cutoff) },
        availability: profile?.availability ?? [],
        danceDates: Array.from({ length: 22 }, (_, index) => date - 6 + index).flatMap(day => {
          const key = localDate(day);
          return hasScheduledDance(key, context.today, weekdays[isoWeekday(day) - 1], dance) ? [key] : [];
        }),
        fixed: [...workload(context, gym), ...gym],
      }, () => crypto.randomUUID());
      setReview(result);
    } catch (problem) {
      setReview(null);
      setError(problem instanceof Error ? problem.message : 'FORTH could not generate the program.');
    }
  }

  return <section className="strength-generator" aria-labelledby="strength-generator-title">
    <h3 id="strength-generator-title">AI Generated</h3>
    <form onSubmit={generate} onChange={() => setReview(null)}>
      <label>Program name<input value={name} maxLength={100} required onChange={event => setName(event.currentTarget.value)} /></label>
      <label>Training split<select value={split} onChange={event => setSplit(event.currentTarget.value as StrengthSplit)}>
        {strengthSplits.map(item => <option key={item}>{item}</option>)}
      </select></label>
      <label>Primary goal<select value={primary} onChange={event => setPrimary(event.currentTarget.value as StrengthGoal)}>
        {strengthGoals.map(goal => <option key={goal}>{goal}</option>)}
      </select></label>
      <fieldset><legend>Secondary goals</legend>
        {strengthGoals.filter(goal => goal !== primary).map(goal => <label className="strength-goal-choice" key={goal}>
          <input type="checkbox" checked={secondary.includes(goal)} onChange={event => {
            setSecondary(event.currentTarget.checked ? [...secondary, goal] : secondary.filter(item => item !== goal));
          }} />{goal}
        </label>)}
      </fieldset>
      <label>Equipment<select value={scope} onChange={event => setScope(event.currentTarget.value as 'saved' | 'bodyweight')}>
        <option value="bodyweight">Bodyweight only</option>
        <option value="saved" disabled={!confirmed.length}>{settings.enabled && currentGym ? currentGym.name : 'Training setup equipment'}</option>
      </select></label>
      {equipment.length > 0 && <p>{equipment.join(', ')} · Bodyweight</p>}
      <p>Experience · {context.preferences?.experience ?? 'Conservative starting level'}</p>
      {profile?.constraints.trim() && <p>Review your saved planning notes before accepting the draft.</p>}
      {!catalog && !failed && <p role="status">Loading the exercise library…</p>}
      {failed && <button className="goal-add" type="button" onClick={retry}>Retry loading the library</button>}
      <div className="strength-actions">
        <button className="goal-add" type="submit" disabled={!catalog}>Generate draft</button>
        <button className="goal-add" type="button" onClick={close}>Close generator</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {review && <div className="strength-plan-review" aria-label="Generated program review">
      {!review.draft ? <p role="status">{review.readiness.state === 'STOP_REVIEW'
        ? 'Review your current recovery information before generating a program.'
        : 'This split needs equipment for an entire workout day. Try Full body or update your gym profile.'}</p> : <>
        <p>{review.draft.days.length} workout days · {review.estimatedWorkSets} working sets in the rotation</p>
        {engine.recoveryPlanning && (review.readiness.state === 'CAUTION' || review.reducedForRecentLoad)
          ? <p>Lower volume based on recent recovery or training load.</p>
          : engine.recoveryPlanning && <p>Recovery data is limited. The draft starts conservatively.</p>}
        <p>{review.evidenceCount ? review.evidenceCount + ' completed FORTH workout(s) available from the past 45 days.' : 'No recent verified FORTH workouts for a starting weight.'}</p>
        {review.weightSources.length ? <ul>{review.weightSources.map(item => <li key={item.exercise}>
          {item.exercise} · {item.kg} kg from comparable sets on {item.dates.join(' and ')}
        </li>)}</ul> : <p>Enter any weights you want to use during review or on your first workout.</p>}
        {review.firstDayHint ? <p>First available day in the next two weeks · {review.firstDayHint}. The saved program follows rotation order.</p>
          : review.scheduling === 'NO_FIT' && <p>No first workout date fits the available schedule and recorded commitments.</p>}
        {review.missingMovements.length > 0 && <ul>{review.missingMovements.map(item =>
          <li key={item.day + item.movement}>{item.day} · No eligible {movementLabels[item.movement]} for the selected equipment.</li>
        )}</ul>}
        {engine.strengthGoals.exercises.length > 0 && <ul aria-label="Saved exercise goals">
          {engine.strengthGoals.exercises.map(goal => {
            const scheduled = review.draft?.days.some(day => day.exercises.some(exercise => exercise.exerciseId === goal.exerciseId));
            const name = [...(catalog?.exercises ?? []), ...custom].find(item => item.id === goal.exerciseId)?.name ?? 'Saved exercise';
            return <li key={goal.exerciseId}>{name} · {goal.kind === 'continuous' ? 'Continuous improvement'
              : `${goal.reps} reps${goal.loadKg === undefined ? '' : ' at ' + goal.loadKg + ' kg'}${goal.due ? ' by ' + goal.due : ''}`}
              {' · '}{scheduled ? 'Included in this draft' : 'Review equipment and exercise choices'}</li>;
          })}
        </ul>}
        <ProgramSummary draft={review.draft} />
        <button className="goal-add" type="button" onClick={() => { if (review.draft) reviewDraft(review.draft); }}>Review and edit draft</button>
      </>}
    </div>}
  </section>;
}
