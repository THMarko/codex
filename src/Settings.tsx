import { type MouseEvent, type ReactNode } from 'react';
import type { AccountArea } from './account/AccountGate';
import Supplements from './Supplements';
import { TrainingPreferencesForm } from './account/TrainingPreferences';
import { destinationHref, type Destination } from './navigation/routes';
import { TodayLayoutEditor } from './ui/TodayDashboard';
import GymProfiles from './training/exercises/GymProfiles';
import { GymModeSettingsForm } from './training/programs/GymModeSettings';
import Administration from './account/Administration';

type Action = { label: string; terms: string; destination: Destination; content?: ReactNode };

export default function Settings({ account, navigate, query, setQuery, section, today, timeZone }: {
  account: AccountArea;
  navigate: (destination: Destination, origin: HTMLElement) => void;
  query: string;
  setQuery: (value: string) => void;
  section?: string;
  today: string;
  timeZone?: string;
}) {
  const local = (label: string, section: string, terms: string, content: ReactNode): Action =>
    ({ label, terms, destination: { view: 'Settings', section }, content });
  const actions: Action[] = [
    local('Appearance & layout', 'appearance', 'today tiles order visibility dashboard customize', <TodayLayoutEditor />),
    local('Gym profiles', 'gym', 'equipment inventory home jungle switch select', <GymProfiles />),
    local('Rest timer', 'rest-timer', 'seconds interval pre workout check in smart rest estimates gym mode', <GymModeSettingsForm />),
    { label: 'Daily checklist & supplements', terms: 'vitamins reminders notifications dose time alerts taken habits',
      destination: { view: 'Today', section: 'supplements' } },
    local('Sync & integrations', 'integrations', 'intervals icu provider export import wearable offline refresh status', account.integrations),
    local('Account & time zone', 'account', 'timezone profile personal data email sign out invitation password', account.profile),
    local('Training preferences', 'training', 'sport setup equipment focus experience engine manual assisted adaptive preset',
      account.trainingPreferences !== undefined ? <TrainingPreferencesForm account={account}
        key={JSON.stringify(account.trainingPreferences)} /> : <p>Training preferences are unavailable.</p>),
    { label: 'Together & privacy', terms: 'friends group invitations share membership leave', destination: { view: 'Together' } },
    ...(account.administrator ? [local('Administration','administration','users account invitations access security',
      <Administration online={account.online} />)] : []),
  ];
  const active = actions.find(action => action.destination.view === 'Settings' && action.destination.section === section);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = actions.filter(action => terms.every(term => (action.label.toLowerCase() + ' ' + action.terms).includes(term)));

  function select(event: MouseEvent<HTMLAnchorElement>, destination: Destination) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(destination, event.currentTarget);
  }

  return <div className="settings-page account-dialog">
    <div className="settings-state">{account.status}</div>
    {active ? <section className="card settings-section" aria-label={active.label}>
      {section !== 'gym' && <h2>{active.label}</h2>}
      {active.content}
    </section> : <section className="card settings-section" aria-label="Settings and features">
      <form role="search" onSubmit={event => {
        event.preventDefault();
        document.getElementById('settings-result-0')?.focus();
      }}>
        <label className="settings-search">Search settings
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Gym, reminders, sync…" />
        </label>
      </form>
      {visible.length ? <ul className="workspace-links">{visible.map((action, index) =>
        <li key={action.label}><a id={'settings-result-' + index} className="feature-shortcut" href={destinationHref(action.destination)}
          onClick={event => select(event, action.destination)}>{action.label}</a></li>)
      }</ul> : <p className="empty" role="status">No settings match “{query.trim()}”.</p>}
    </section>}
    {section === 'account' && <Supplements day={today} today={today} timeZone={timeZone} manage profile />}
    {(!section || section === 'account') && account.signOutAction &&
      <footer className="settings-sign-out">{account.signOutAction}</footer>}
  </div>;
}
