import { type MouseEvent, type ReactNode } from 'react';
import type { AccountArea } from './account/AccountGate';
import { TrainingPreferencesForm } from './account/TrainingPreferences';
import { destinationHref, type Destination } from './navigation/routes';
import { TodayLayoutEditor } from './ui/TodayDashboard';
import GymProfiles from './training/exercises/GymProfiles';
import { GymModeSettingsForm } from './training/programs/GymModeSettings';
import { NotificationSettingsPanel } from './notifications/Notifications';
import type { NotificationsState } from './notifications/useNotifications';
import { engineFeatureLabels } from '../packages/user-sync/src/strengthEnginePreferences';

type Section = {
  id: string;
  name: string;
  terms: string;
  content: ReactNode;
};

export default function Settings({ compact, account, navigate, notifications, query, setQuery }: {
  compact: boolean;
  account: AccountArea;
  navigate: (destination: Destination) => void;
  notifications: NotificationsState;
  query: string;
  setQuery: (value: string) => void;
}) {
  function shortcut(label: string, destination: Destination) {
    function activate(event: MouseEvent<HTMLAnchorElement>) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(destination);
    }
    return <a className="feature-shortcut" href={destinationHref(destination)} onClick={activate}>{label}</a>;
  }

  const sections: Section[] = [
    ...(compact ? [{
      id: 'appearance', name: 'Appearance & layout', terms: 'today tiles order reset visibility home dashboard customize',
      content: <TodayLayoutEditor />,
    }] : []),
    { id: 'training', name: 'Training & gym', terms: 'profile setup sports goals equipment calendar programme plan endurance training focus experience engine manual assisted adaptive preset previous performance ' +
      Object.values(engineFeatureLabels).join(' ').toLowerCase(),
      content: <>
        <div className="settings-links">
          {shortcut('Training setup', { view: 'Training', section: 'training-profile' })}
          {shortcut('Sport goals', { view: 'Training', section: 'training-goals' })}
          {!compact && shortcut('Strength goals', { view: 'Training', section: 'strength-goals' })}
          {shortcut('Calendar', { view: 'Calendar' })}
        </div>
        {account.trainingPreferences !== undefined && <TrainingPreferencesForm account={account}
          key={JSON.stringify(account.trainingPreferences)} />}
        <GymProfiles />
        <GymModeSettingsForm />
      </> },
    { id: 'notifications', name: 'Notifications', terms: 'reminders vitamins supplements dose time alerts taken quiet hours sound device recovery workout together program',
      content: <NotificationSettingsPanel state={notifications}
        scheduleLink={shortcut('Manage supplement schedule', { view: 'Today', section: 'supplements' })} /> },
    { id: 'integrations', name: 'Integrations', terms: 'intervals icu provider sync export import wearable offline refresh status',
      content: account.integrations },
    { id: 'together-privacy', name: 'Together & privacy', terms: 'friends group invitations share membership',
      content: shortcut('Manage groups and invitations', { view: 'Together' }) },
    { id: 'account', name: 'Account', terms: 'profile time zone timezone personal data email sign out invitation password',
      content: account.profile },
  ];
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = sections.filter(section => terms.every(term => (section.name.toLowerCase() + ' ' + section.terms).includes(term)));

  return <div className="settings-page account-dialog">
    <form role="search" onSubmit={event => {
      event.preventDefault();
      const first = visible[0] && document.getElementById(visible[0].id);
      first?.focus();
    }}>
      <label className="settings-search">Search settings
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Settings or features" />
      </label>
    </form>
    <div className="settings-state">{account.status}</div>
    {visible.length ? visible.map(section => <section key={section.id} className="card settings-section" id={section.id}
      tabIndex={-1} aria-labelledby={section.id + '-title'}>
      <h2 id={section.id + '-title'}>{section.name}</h2>
      {section.content}
    </section>) : <p className="empty" role="status">No settings match “{query.trim()}”.</p>}
  </div>;
}
