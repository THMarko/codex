import { useEffect, useState, type FormEvent } from 'react';
import { workoutRequest } from './api';

type Invite = { id:string; email:string|null; status:string; createdAt:string; expiresAt:string; redeemedAt:string|null; verifying:boolean };
type Member = { id:string; email:string; name:string; status:string; createdAt:string; admin:boolean };
type Dashboard = { counts:Record<string,number>; invites:Invite[]; users:Member[] };
type Change = { action:'revoke'|'suspend'|'reactivate'|'sessions'; id:string; label:string };
const labels = { users:'Registered users', pending:'Pending invitations', accepted:'Accepted invitations', expired:'Expired invitations', suspended:'Suspended accounts' };
const date = (value: string) => new Intl.DateTimeFormat('en',{ dateStyle:'medium' }).format(new Date(value));

export default function Administration({ online }: { online:boolean }) {
  const [data,setData] = useState<Dashboard>();
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(0);
  const [link,setLink] = useState('');
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [revision,setRevision] = useState(0);
  useEffect(() => {
    if (!online) { setData(undefined); setLink(''); return; }
    const scope = new AbortController();
    void workoutRequest<Dashboard>('administration?' + new URLSearchParams({ q:search,page:String(page) }),undefined,scope.signal)
      .then(setData).catch(problem => { if (!scope.signal.aborted) setError(problem.message); });
    return () => scope.abort();
  },[search,page,revision,online]);

  async function mutate(input: object, message: string) {
    if (!online || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await workoutRequest<{ link?:string }>('administration',input);
      if (result.link) setLink(result.link);
      setNotice(message); setRevision(n => n + 1);
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Try again.'); }
    finally { setBusy(false); }
  }
  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void mutate({ action:'create',email:values.get('email'),days:Number(values.get('days')) },'Invitation created.');
  }
  function change(item: Change) {
    if (window.confirm(item.label + '?')) void mutate(item,'Change saved.');
  }
  async function share() {
    try { await navigator.share({ title:'Join FORTH',url:link }); }
    catch (error) { if (!(error instanceof DOMException) || error.name !== 'AbortError') setNotice('Sharing is unavailable. Copy the link instead.'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(link); setNotice('Invitation link copied.'); }
    catch { setNotice('Select the invitation link and copy it manually.'); }
  }

  return <div className="beta-panel">
    {!online && <p role="status">Administration requires an internet connection.</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {data && <>
      <dl className="beta-counts">{Object.entries(labels).map(([key,label]) => <div key={key}><dt>{label}</dt><dd>{data.counts[key]}</dd></div>)}</dl>
      <section><h3>Account invitations</h3>
        <form className="account-form" onSubmit={generate}>
          <div className="sync-range">
            <label>Restrict to email (optional)<input name="email" type="email" maxLength={254} /></label>
            <label>Expires in (days)<input name="days" type="number" required min={1} max={30} defaultValue={7} /></label>
          </div>
          <button disabled={busy}>Generate invitation</button>
        </form>
        {link && <div className="account-form">
          <label>Invitation link<input readOnly value={link} onFocus={event => event.target.select()} /></label>
          <div className="beta-actions">
            <button type="button" className="account-action" onClick={() => void copy()}>Copy link</button>
            {typeof navigator.share === 'function' && <button type="button" className="account-action" onClick={() => void share()}>Share</button>}
          </div>
        </div>}
        <ul className="beta-list">{data.invites.slice(0,50).map(invite => <li key={invite.id}>
          <div><strong>{invite.email ?? 'Open invitation'}</strong><small>{invite.verifying ? 'Awaiting verification' : invite.status} · Created {date(invite.createdAt)} · Expires {date(invite.expiresAt)}{invite.redeemedAt && ' · Redeemed ' + date(invite.redeemedAt)}</small></div>
          {invite.status === 'pending' && <button className="account-action" disabled={busy} onClick={() =>
            change({ action:'revoke',id:invite.id,label:'Revoke this invitation' })}>Revoke</button>}
        </li>)}</ul>
      </section>
      <section><h3>Users</h3>
        <form className="account-form" onSubmit={event => event.preventDefault()}>
          <label>Search users<input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} /></label>
        </form>
        <ul className="beta-list">{data.users.slice(0,50).map(user => <li key={user.id}>
          <div><strong>{user.name || user.email}</strong><small>{user.name && user.email + ' · '}{user.status}{user.admin && ' · Administrator'} · Joined {date(user.createdAt)}</small></div>
          <div className="beta-actions">
            <button className="account-action" disabled={busy} onClick={() => change({ action:user.status === 'Suspended' ? 'reactivate' : 'suspend',
              id:user.id,label:(user.status === 'Suspended' ? 'Reactivate ' : 'Suspend ') + user.email })}>{user.status === 'Suspended' ? 'Reactivate' : 'Suspend'}</button>
            <button className="account-action" disabled={busy} onClick={() => change({ action:'sessions',id:user.id,label:'Revoke sessions for ' + user.email })}>Revoke sessions</button>
          </div>
        </li>)}</ul>
        {data.users.length === 0 && <p>No matching users.</p>}
      </section>
      <div className="beta-actions">
        {page > 0 && <button className="account-action" onClick={() => setPage(n => n - 1)}>Previous</button>}
        {(data.users.length > 50 || data.invites.length > 50) && <button className="account-action" onClick={() => setPage(n => n + 1)}>Next</button>}
      </div>
    </>}
  </div>;
}
