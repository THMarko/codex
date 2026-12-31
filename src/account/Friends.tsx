import { useEffect, useState, type FormEvent } from 'react';
import { workoutRequest } from './api';

type Friend = { id:string; name:string; direction:'sent'|'received'|'friend' };
export default function Friends({ online }: { online:boolean }) {
  const [rows,setRows] = useState<Friend[]>([]);
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    function load() {
      void workoutRequest<{ friends:Friend[] }>('together/friends',undefined,controller.signal)
        .then(data => setRows(data.friends)).catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    }
    load();
    window.addEventListener('focus',load,{ signal:controller.signal });
    return () => controller.abort();
  },[online,revision]);

  async function update(action: string, fields: object) {
    setBusy(true); setError(''); setNotice('');
    try {
      await workoutRequest('together/friends',{ action,...fields });
      if (action === 'invite') setNotice('If this person can receive an invitation, it will appear in their Together tab.');
      setRevision(n => n + 1);
      return true;
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Try again.'); }
    finally { setBusy(false); }
    return false;
  }
  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    void update('invite',{ email:new FormData(form).get('email') }).then(saved => { if(saved) form.reset(); });
  }
  return <section className="card account-dialog beta-panel" aria-label="Friends">
    <h2>Friends</h2>
    {!online && <p role="status">Connect to manage your friends.</p>}
    <form className="account-form" onSubmit={invite}>
      <label>Friend’s FORTH email<input name="email" type="email" required maxLength={254} disabled={!online || busy} /></label>
      <button disabled={!online || busy}>Invite Friend</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {(['received','sent','friend'] as const).map(direction => {
      const entries = rows.filter(row => row.direction === direction);
      return entries.length > 0 && <div key={direction}>
        <h3>{direction === 'received' ? 'Received invitations' : direction === 'sent' ? 'Pending invitations' : 'Your friends'}</h3>
        <ul className="beta-list">{entries.map(friend => <li key={friend.id}><strong>{friend.name}</strong><div className="beta-actions">
          {(direction === 'received' ? [['accept','Accept'],['decline','Decline']] : direction === 'sent' ? [['cancel','Cancel invitation']] : [['remove','Remove friend']])
            .map(([action,label]) => <button className="account-action" key={action} disabled={!online || busy} onClick={() => {
              if (action !== 'remove' || window.confirm('Remove ' + friend.name + ' from your friends?')) void update(action,{ id:friend.id });
            }}>{label}</button>)}
        </div></li>)}</ul>
      </div>;
    })}
  </section>;
}
