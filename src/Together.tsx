import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { GroupChange, GroupDashboard } from '../packages/user-sync/src/together';
import { GymProfileSharing } from './training/exercises/GymProfileSharing';
import { SharedGymWorkouts } from './training/programs/GymWorkoutSharing';
import { workoutRequest } from './account/api';
import Friends from './account/Friends';

const dateLabel = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });
const inviteFormat = /^[a-f0-9]{48}$/;

function inviteFrom(value: string) {
  const input = value.trim();
  if (inviteFormat.test(input)) return input;
  try {
    const link = new URL(input);
    if (link.pathname.replace(/\/$/, '') !== '/together' || !['https:', 'http:'].includes(link.protocol)) return '';
    const token = new URLSearchParams(link.hash.slice(1)).get('invite') ?? '';
    return inviteFormat.test(token) ? token : '';
  } catch { return ''; }
}

function readInvitation() {
  const token = new URLSearchParams(location.hash.slice(1)).get('invite') ?? '';
  return inviteFormat.test(token) ? token : '';
}

export default function Together({ authenticated, owner, friendships }: { authenticated: boolean; owner: string | null; friendships?: boolean }) {
  const [groups, setGroups] = useState<GroupDashboard['groups'] | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [invitation, setInvitation] = useState(readInvitation);
  const [membershipOpen, setMembershipOpen] = useState(() => new URLSearchParams(location.hash.slice(1)).has('invite'));
  const [leaving, setLeaving] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const pending = useRef<AbortController | null>(null);
  const loading = useRef<AbortController | null>(null);
  const createAttempt = useRef<{ name: string; groupId: string } | null>(null);

  function load(signal?: AbortSignal) {
    if (!authenticated || !navigator.onLine || pending.current) return;
    loading.current?.abort();
    const controller = new AbortController();
    loading.current = controller;
    const requestSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]);
    setLoadError('');
    void workoutRequest<GroupDashboard>('together', undefined, requestSignal).then(data => {
      if (!requestSignal.aborted) setGroups(data.groups);
    }).catch(problem => {
      if (!controller.signal.aborted && !signal?.aborted) setLoadError(problem instanceof Error ? problem.message : 'Could not open your groups.');
    });
  }

  useEffect(() => {
    function consumeInvitation() {
      if (!new URLSearchParams(location.hash.slice(1)).has('invite')) return;
      const next = readInvitation();
      setInvitation(next);
      setMembershipOpen(true);
      setNotice('');
      setError(next ? '' : 'This invitation link is incomplete. Paste a fresh link below.');
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    const scope = new AbortController();
    consumeInvitation();
    window.addEventListener('hashchange', consumeInvitation, { signal: scope.signal });
    const connectionChanged = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) load(scope.signal);
    };
    connectionChanged();
    window.addEventListener('online', connectionChanged, { signal: scope.signal });
    window.addEventListener('offline', connectionChanged, { signal: scope.signal });
    window.addEventListener('focus', () => load(scope.signal), { signal: scope.signal });
    return () => {
      scope.abort();
      loading.current?.abort();
      pending.current?.abort();
    };
  }, [authenticated]);

  async function update(change: GroupChange) {
    if (pending.current || !authenticated || !navigator.onLine) return false;
    loading.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    setLink('');
    try {
      const result = await workoutRequest<GroupDashboard>('together', change, controller.signal);
      if (controller.signal.aborted) return false;
      setGroups(result.groups);
      setLoadError('');
      if (result.invitationLink) setLink(result.invitationLink);
      if (change.action === 'accept' || change.action === 'decline') {
        setInvitation('');
        setNotice(change.action === 'accept' ? 'Invitation accepted.' : 'Invitation declined.');
      }
      if (change.action === 'leave') {
        setLeaving(null);
        setNotice('You left the group.');
      }
      return true;
    } catch (problem) {
      if (!controller.signal.aborted) {
        const message = problem instanceof Error ? problem.message : 'Could not save this group change.';
        setError((change.action === 'accept' || change.action === 'decline') && /expired|unavailable|used|no longer/i.test(message)
          ? message + ' Ask a group owner for a fresh link.' : message);
      }
      return false;
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (createAttempt.current?.name !== name) createAttempt.current = { name, groupId: crypto.randomUUID() };
    void update({ action: 'create', ...createAttempt.current }).then(saved => {
      if (saved) {
        createAttempt.current = null;
        form.reset();
      }
    });
  }

  const readOnly = !authenticated || !online || busy;
  return <section className="together-page" aria-label="Together groups">
    {friendships && authenticated && <Friends key={owner} online={online} />}
    <section className="card" aria-labelledby="groups-heading">
      <div className="tile-heading"><h2 id="groups-heading">Your groups</h2></div>
      {!authenticated && <p className="empty">Sign in to create or join a group.</p>}
      {authenticated && !online && <p role="status">Reconnect to update your groups.</p>}
      {authenticated && online && groups === null && !error && <p role="status">Loading groups…</p>}
      {groups?.length === 0 && <p className="empty">You haven’t joined a group yet.</p>}
      {groups && groups.length > 0 && <ul className="together-groups">
        {groups.map(group => <li key={group.id}>
          <div className="tile-heading">
            <div><h3>{group.name}</h3><p>{group.memberCount} {group.memberCount === 1 ? 'member' : 'members'} · {group.role === 'owner' ? 'Owner' : 'Member'}</p></div>
            <div className="strength-actions">
              {group.role === 'owner' && <button type="button" className="goal-add" disabled={readOnly}
                onClick={() => void update({ action: 'invite', groupId: group.id })}>Create invite link</button>}
              <button type="button" className="goal-add" disabled={readOnly}
                aria-expanded={leaving === group.id} onClick={() => setLeaving(leaving === group.id ? null : group.id)}>Leave group</button>
            </div>
          </div>
          {leaving === group.id && <div className="together-leave">
            <p>Leave {group.name}? Your shares will be removed from this group.</p>
            {group.role === 'owner' && <p>If other members remain, ownership passes to the longest-standing member.
              Otherwise, the group closes and unused invitations are revoked.</p>}
            <div className="strength-actions">
              <button type="button" className="goal-add" disabled={readOnly}
                onClick={() => void update({ action: 'leave', groupId: group.id })}>Confirm leave</button>
              <button type="button" className="goal-add" disabled={busy} onClick={() => setLeaving(null)}>Stay in group</button>
            </div>
          </div>}
          {owner && <GymProfileSharing groupId={group.id} online={online} />}
          {owner && <SharedGymWorkouts owner={owner} groupId={group.id} />}
          {group.invitations.length > 0 && <ul className="together-invitations">
            {group.invitations.map(invite => <li key={invite.id}>
              <span>Invite expires {dateLabel.format(new Date(invite.expiresAt))}</span>
              <button type="button" className="feature-shortcut" disabled={readOnly}
                onClick={() => void update({ action: 'revoke', groupId: group.id, invitationId: invite.id })}>Revoke invite</button>
            </li>)}
          </ul>}
        </li>)}
      </ul>}
      {link && <div className="account-form together-share">
        <label>One-time invite link<input readOnly value={link} spellCheck={false} onFocus={event => event.target.select()} /></label>
        {navigator.clipboard && <button type="button" onClick={() => void navigator.clipboard.writeText(link)
          .then(() => setNotice('Invite link copied.')).catch(() => setNotice('Select the invitation link to copy it.'))}>Copy link</button>}
      </div>}
    </section>
    <section className="card" aria-labelledby="join-heading">
      <div className="tile-heading"><h2 id="join-heading">Membership</h2></div>
      {authenticated && <details className="gym-recorded" open={membershipOpen} onToggle={event => setMembershipOpen(event.currentTarget.open)}>
        <summary>Create or join a group</summary>
              {!invitation && <form className="account-form" onSubmit={create}>
        <label>Group name<input name="name" maxLength={80} required disabled={readOnly} /></label>
        <button type="submit" disabled={readOnly}>Create group</button>
      </form>}

        {invitation ? <>
        <p>You’ve opened a group invitation.</p>
        <div className="habit-actions">
          <button type="button" disabled={readOnly} className="primary" onClick={() => void update({ action: 'accept', token: invitation })}>Accept invitation</button>
          <button type="button" disabled={readOnly} onClick={() => void update({ action: 'decline', token: invitation })}>Decline invitation</button>
          <button type="button" onClick={() => { setInvitation(''); setError(''); }}>Use another link</button>
        </div>
      </> : <form className="account-form" onSubmit={event => {
        event.preventDefault();
        const value = inviteFrom(String(new FormData(event.currentTarget).get('invite') ?? ''));
        if (value) {
          setError('');
          setInvitation(value);
        } else setError('Enter a valid FORTH invitation link.');
      }}>
        <label>Invitation link<input name="invite" required spellCheck={false} disabled={readOnly} /></label>
        <button type="submit" disabled={readOnly}>Review invitation</button>
      </form>}
      </details>}
      {!authenticated && <p className="empty">Group invitations are available from your FORTH account.</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {authenticated && online && loadError && <button type="button" className="goal-add" onClick={() => load()}>Retry groups</button>}
    </section>
  </section>;
}
