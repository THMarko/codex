import { useState } from 'react';
import { gymGoals, type GymGoal, type GymProfile } from '../../../packages/engine-core/src/gym/contracts';
import { gymModeSettingsKey } from '../../../packages/user-sync/src/contract';
import { muscleGroups } from '../../../packages/user-sync/src/strengthSession';
import { userStorage } from '../../sync/storage';
import { useExerciseCatalog } from '../exercises/useExerciseCatalog';
import { useStrengthWorkspace } from '../exercises/strengthWorkspace';
import { gymEngineProfile } from './gymEngineBridge';

const labels:Record<GymGoal,string>={HYPERTROPHY:'Build muscle',STRENGTH:'Build strength',WEIGHT_MANAGEMENT:'Weight management',
  ENDURANCE:'Muscular endurance',ATHLETICISM:'Athletic performance',GENERAL_FITNESS:'General fitness'};

export function GymEnginePreferences() {
  const [profile,setProfile]=useState(gymEngineProfile);
  const [query,setQuery]=useState('');
  const [problem,setProblem]=useState(false);
  const {catalog}=useExerciseCatalog(true);
  const workspace=useStrengthWorkspace();
  const exercises=[...(catalog?.exercises ?? []),...workspace.exercises.filter(exercise=>!exercise.archived)];
  function save(next:GymProfile) {
    try {
      const stored=JSON.parse(userStorage.getItem(gymModeSettingsKey) ?? '{}') ?? {};
      userStorage.setItem(gymModeSettingsKey,JSON.stringify({...stored, engine:next}));
      setProfile(next);
      setProblem(false);
    } catch { setProblem(true); }
  }
  function toggle(list:readonly string[],value:string) { return list.includes(value)?list.filter(item=>item!==value):[...list,value]; }
  function exercisePreference(id:string,choice:string) {
    const favorite=(profile.favorite ?? []).filter(item=>item!==id);
    const avoid=(profile.avoid ?? []).filter(item=>item!==id);
    if (choice==='favorite') favorite.push(id);
    if (choice==='avoid') avoid.push(id);
    save({...profile,favorite,avoid});
  }
  const savedIds=[...(profile.favorite ?? []),...(profile.avoid ?? [])];
  const shown=exercises.filter(exercise=>query.trim()?exercise.name.toLowerCase().includes(query.trim().toLowerCase()):savedIds.includes(exercise.id)).slice(0,12);
  return <section className="gym-settings" aria-label="Gym Engine preferences">
    <h3>Gym training preferences</h3>
    <label>Training experience<select value={profile.experience} onChange={event=>save({...profile,experience:event.currentTarget.value as GymProfile['experience']})}>
      <option value="BEGINNER">Beginner</option><option value="INTERMEDIATE">Intermediate</option><option value="ADVANCED">Advanced</option>
    </select></label>
    <fieldset><legend>Training goals</legend>{gymGoals.map(goal=><label className="gym-exercise-complete" key={goal}>
      <input type="checkbox" checked={profile.goals.includes(goal)} onChange={()=>save({...profile,goals:toggle(profile.goals,goal) as GymGoal[]})} />{labels[goal]}
    </label>)}</fieldset>
    <fieldset><legend>Muscles to prioritize</legend>{muscleGroups.map(muscle=><label className="gym-exercise-complete" key={muscle}>
      <input type="checkbox" checked={profile.priorityMuscles.includes(muscle)} onChange={()=>save({...profile,priorityMuscles:toggle(profile.priorityMuscles,muscle)})} />{muscle}
    </label>)}</fieldset>
    <label>Core training<select value={profile.absMode} onChange={event=>save({...profile,absMode:event.currentTarget.value as GymProfile['absMode']})}>
      <option value="ENGINE_WEEKLY">Include in the weekly plan</option><option value="SELF_AT_END">Choose my own at the end</option>
    </select></label>
    <label>Workout time limit (optional, minutes)<input type="number" inputMode="numeric" min={1} max={1440} value={profile.durationMinutes ?? ''}
      onChange={event=>save({...profile,durationMinutes:event.currentTarget.value ? Math.min(1440,Math.max(1,Number(event.currentTarget.value))) : undefined})} /></label>
    <details><summary>Exercise preferences</summary>
      <label>Search exercises<input type="search" value={query} onChange={event=>setQuery(event.currentTarget.value)} /></label>
      {shown.map(exercise=><label key={exercise.id}>{exercise.name}<select value={profile.favorite?.includes(exercise.id)?'favorite':profile.avoid?.includes(exercise.id)?'avoid':''}
        onChange={event=>exercisePreference(exercise.id,event.currentTarget.value)}><option value="">No preference</option>
        <option value="favorite">Favorite</option><option value="avoid">Avoid in generated workouts</option></select></label>)}
    </details>
    {problem && <p role="alert">Preferences could not be saved.</p>}
  </section>;
}
