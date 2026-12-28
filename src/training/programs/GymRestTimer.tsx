import { useEffect, useState } from 'react';
import { maxRestSeconds, readRestTimer, remainingRestMs, startRest, toggleRestPause, type RestTimerState } from './restTimerState';

export function useGymRestTimer(owner: string | null, workoutId?: string) {
  const prefix = owner && 'forth.gym-rest.v1.' + owner;
  const preferenceKey = prefix && prefix + '.auto';
  const timerKey = prefix && workoutId ? prefix + '.session.' + workoutId : null;
  const [timer, setTimer] = useState<{ key: string | null; value: RestTimerState | null }>({ key: null, value: null });
  const [automatic, setAutomatic] = useState(false);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    function restore(event?: StorageEvent) {
      if (event && event.key !== null && event.key !== timerKey && event.key !== preferenceKey) return;
      try {
        setAutomatic(!!preferenceKey && localStorage.getItem(preferenceKey) === 'true');
        setTimer({ key: timerKey, value: timerKey ? readRestTimer(JSON.parse(localStorage.getItem(timerKey) ?? 'null')) : null });
        setStorageError(false);
      } catch { setStorageError(true); }
    }
    restore();
    window.addEventListener('storage', restore);
    return () => window.removeEventListener('storage', restore);
  }, [preferenceKey, timerKey]);

  function update(next: RestTimerState | null) {
    if (!timerKey) return;
    setTimer({ key: timerKey, value: next });
    try {
      if (next) localStorage.setItem(timerKey, JSON.stringify(next));
      else localStorage.removeItem(timerKey);
      setStorageError(false);
    } catch { setStorageError(true); }
  }

  function setAuto(checked: boolean) {
    if (!preferenceKey) return;
    setAutomatic(checked);
    try { localStorage.setItem(preferenceKey, String(checked)); setStorageError(false); }
    catch { setStorageError(true); }
  }

  return { timer: timer.key === timerKey ? timer.value : null, update, automatic, setAuto, storageError,
    afterSet(seconds: number) { if (automatic) update(startRest(seconds, Date.now())); } };
}

export function GymRestTimer({ clock, prescribedSeconds }: {
  clock: ReturnType<typeof useGymRestTimer>;
  prescribedSeconds: number;
}) {
  const [customSeconds, setCustomSeconds] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const endsAt = clock.timer?.endsAt;
  useEffect(() => {
    if (endsAt === undefined) return;
    let interval: number | undefined;
    function tick() {
      const time = Date.now();
      setNow(time);
      if (endsAt !== undefined && time >= endsAt) window.clearInterval(interval);
    }
    interval = window.setInterval(tick, 250);
    tick();
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pageshow', tick);
      window.removeEventListener('focus', tick);
    };
  }, [endsAt]);

  const duration = customSeconds ?? String(prescribedSeconds || 60);
  const remaining = clock.timer ? Math.ceil(remainingRestMs(clock.timer, now) / 1000) : null;
  const display = remaining === null ? null : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  const canStart = duration.trim() !== '' && !!startRest(Number(duration), now);
  return <section className="card gym-rest-timer" aria-label="Rest timer">
    <div className="gym-rest-heading">
      <h2>Rest timer</h2>
      {display && <span role="timer" aria-label="Rest remaining">{display}</span>}
    </div>
    {remaining === 0 && <p role="status">Rest complete.</p>}
    {clock.timer?.pausedMs !== undefined && <p role="status">Paused</p>}
    <div className="strength-actions">
      {(!clock.timer || remaining === 0) && <>
        <label>Rest (sec)<input type="number" inputMode="numeric" min="1" max={maxRestSeconds} value={duration}
          onChange={event => setCustomSeconds(event.target.value)} /></label>
        <button type="button" className="goal-add" disabled={!canStart} onClick={() => {
          const time = Date.now();
          setNow(time);
          clock.update(startRest(Number(duration), time));
        }}>Start rest</button>
      </>}
      {clock.timer && remaining !== 0 && <button type="button" className="goal-add" onClick={() => {
        if (clock.timer) { const time = Date.now(); setNow(time); clock.update(toggleRestPause(clock.timer, time)); }
      }}>{clock.timer.pausedMs === undefined ? 'Pause rest' : 'Resume rest'}</button>}
      {clock.timer && <button type="button" className="goal-add" onClick={() => clock.update(null)}>Reset rest</button>}
    </div>
    <label className="gym-exercise-complete"><input type="checkbox" checked={clock.automatic}
      onChange={event => clock.setAuto(event.currentTarget.checked)} />Auto-start after saving a set</label>
    {clock.storageError && <p role="alert">The browser could not save the rest timer on this device.</p>}
  </section>;
}
