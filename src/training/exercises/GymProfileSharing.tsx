import { useEffect, useRef, useState, type FormEvent } from 'react';
import { gymProfileSnapshot } from '../../../packages/user-sync/src/gymProfile';
import type { GymProfileShareChange, SharedGymProfile } from '../../../packages/user-sync/src/together';
import { workoutRequest } from '../../account/api';
import { readStrengthWorkspace, saveGymProfile, useStrengthWorkspace } from './strengthWorkspace';

type Shares = { profiles: SharedGymProfile[] };

export function GymProfileSharing({ groupId, online }: { groupId: string; online: boolean }) {
  const { gyms } = useStrengthWorkspace();
  const [open, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<SharedGymProfile[] | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    if (!open || !online) return;
    const lifetime = new AbortController();
    function load() {
      if (mutation.current || lifetime.signal.aborted) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setError('');
      void workoutRequest<Shares>('together/gyms?' + new URLSearchParams({ group: groupId }), undefined,
        AbortSignal.any([lifetime.signal, controller.signal])).then(result => {
        if (!lifetime.signal.aborted && !controller.signal.aborted) setProfiles(result.profiles);
      }).catch(problem => {
        if (lifetime.signal.aborted || controller.signal.aborted) return;
        setProfiles(null);
        setError(problem instanceof Error ? problem.message : 'Shared gym profiles could not be loaded.');
      });
    }
    load();
    window.addEventListener('focus', load, { signal: lifetime.signal });
    return () => lifetime.abort();
  }, [groupId, online, open, refresh]);

  const available = gyms.filter(gym => !gym.archived);
  const selectedGym = available.find(gym => gym.id === selected);
  const alreadyShared = profiles?.some(row => row.profileId === selected);

  async function update(change: GymProfileShareChange) {
    if (!online || mutation.current) return;
    request.current?.abort();
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await workoutRequest<Shares>('together/gyms', change, controller.signal);
      if (controller.signal.aborted) return;
      setProfiles(result.profiles);
      setNotice(change.share ? 'Gym profile shared with this group.' : 'Gym profile unshared.');
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Could not update sharing.');
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const gym = readStrengthWorkspace().gyms.find(item => item.id === selected && !item.archived);
    if (!gym) { setError('Choose an active gym profile.'); return; }
    void update({ groupId, profileId: gym.id, share: true, profile: gymProfileSnapshot(gym) });
  }

  function copy(item: SharedGymProfile) {
    setError('');
    try {
      if (!readStrengthWorkspace().gyms.some(gym => gym.id === item.id)) saveGymProfile(item.id, item.profile);
      setNotice(item.profile.name + ' saved to Gym profiles.');
    } catch { setError('Could not save a copy of this gym profile.'); }
  }

  return <details className="together-gyms" onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>Shared gym profiles</summary>
    {open && (online ? <>
      {available.length ? <form className="habit-form" onSubmit={publish}>
        <label>Gym profile<select value={selected} onChange={event => setSelected(event.currentTarget.value)} disabled={busy} required>
          <option value="">Choose a gym</option>
          {available.map(gym => <option key={gym.id} value={gym.id}>{gym.name}</option>)}
        </select></label>
        <p>Group members can see the gym name and equipment list and save their own copy.</p>
        <button type="submit" className="goal-add" disabled={!selectedGym || busy}>
          {alreadyShared ? 'Update shared gym' : 'Share gym'}
        </button>
      </form> : <p>Add a gym in Settings to share it here.</p>}
      {!profiles && !error && <p role="status">Loading shared gym profiles…</p>}
      {profiles?.length === 0 && <p>No gym profiles have been shared yet.</p>}
      {profiles && profiles.length > 0 && <ul className="together-gym-list">{profiles.map(item => {
        const { profile, profileId } = item;
        const copied = gyms.some(gym => gym.id === item.id);
        return <li key={item.id}>
          <details className="together-gym-profile">
            <summary>{profile.name}{profileId && ' · Your share'}</summary>
            <p>{profile.complete ? 'Complete equipment list' : 'Equipment list may be incomplete'}</p>
            {profile.equipment.length ? <ul>{profile.equipment.map((equipment, index) => <li key={index}>
              {equipment.type}{equipment.label && ' · ' + equipment.label}
              {equipment.minKg !== undefined && ' · Min ' + equipment.minKg + ' kg'}
              {equipment.maxKg !== undefined && ' · Max ' + equipment.maxKg + ' kg'}
              {equipment.stepKg !== undefined && ' · Step ' + equipment.stepKg + ' kg'}
            </li>)}</ul> : <p>No equipment listed.</p>}
            {profileId ? <button type="button" className="goal-add" disabled={busy}
              onClick={() => void update({ groupId, profileId, share: false })}>Unshare gym</button>
              : <button type="button" className="goal-add" disabled={copied || busy} onClick={() => copy(item)}>
                {copied ? 'Copy saved' : 'Save a copy'}</button>}
          </details>
        </li>;
      })}</ul>}
      {error && <><p role="alert">{error}</p><button type="button" className="feature-shortcut" disabled={busy}
        onClick={() => setRefresh(value => value + 1)}>Refresh shared gyms</button></>}
      {notice && <p role="status">{notice}</p>}
    </> : <p>Reconnect to open shared gym profiles.</p>)}
  </details>;
}
