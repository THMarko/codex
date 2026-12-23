import { useEffect, useState } from 'react';
import { readHabits } from '../habits';
import { readSupplements } from '../Supplements';
import { userStorageChanged } from '../sync/storage';
import type { TrainingEntry } from '../journal';

export default function TodayFocus({ today, workout, dance, completed, details, calendar, lifestyle }: {
  today: string; workout?: TrainingEntry; dance: boolean; completed?: TrainingEntry;
  details: (id: string) => void; calendar: () => void; lifestyle: () => void;
}) {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    function refresh() {
      try {
        const vitamins = readSupplements(today);
        const habits = readHabits(today).filter(item => !item.checked && item.weeklyTarget === null
          && !(vitamins.length && item.id === 'Supplements'));
        setRemaining(habits.length + vitamins.filter(item => !item.taken).length);
      } catch { setRemaining(0); }
    }
    refresh();
    window.addEventListener(userStorageChanged, refresh);
    return () => window.removeEventListener(userStorageChanged, refresh);
  }, [today]);
  if (!workout && !dance && !completed && !remaining) return null;
  return <section className="card focus-card" aria-labelledby="today-focus-title">
    <h2 id="today-focus-title">Today's Focus</h2>
    {workout ? <><p>{workout.cloudTitle || workout.sport} scheduled today</p>
      <button type="button" className="feature-shortcut" onClick={() => details(workout.id)}>Open today’s workout</button></>
      : dance ? <><p>Folk dance scheduled today</p>
        <button type="button" className="feature-shortcut" onClick={calendar}>Open Calendar</button></>
      : remaining ? <><p>{remaining} {remaining === 1 ? 'check-in' : 'check-ins'} left today</p>
        <button type="button" className="feature-shortcut" onClick={lifestyle}>Open daily check-ins</button></>
      : completed && <><p>{completed.sport} logged today</p>
        <button type="button" className="feature-shortcut" onClick={() => details(completed.id)}>Review workout</button></>}
  </section>;
}

