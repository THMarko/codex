export const primaryViews = ['Today', 'Training', 'Calendar', 'Progress'] as const;
export type PrimaryView = typeof primaryViews[number];
export type View = PrimaryView | 'Together' | 'Settings' | 'Gym' | 'Workout setup' | 'Workout testing' | 'Workout summary';
export type Destination = { view: View; day?: string; section?: string; exercise?: string; sessionId?: string; workout?: string };

const paths: Record<View, string> = {
  Today: '/', Training: '/training', Progress: '/progress', Together: '/together',
  Calendar: '/calendar', Settings: '/settings', Gym: '/gym', 'Workout setup': '/gym/setup', 'Workout testing': '/gym/testing', 'Workout summary': '/gym/summary',
};

const sections: Partial<Record<View, readonly string[]>> = {
  'Workout setup': ['gym', 'focus', 'muscles', 'mode'],
  Today: ['habits', 'supplements'],
  Training: ['strength', 'endurance', 'library', 'gym-profiles', 'training-profile', 'training-goals'],
  Progress: ['strength', 'habit-consistency', 'workout-history', 'weight'],
  Settings: ['appearance', 'training', 'gym', 'rest-timer', 'notifications', 'integrations', 'together-privacy', 'account'],
};

const exerciseIdFormat = /^[a-z0-9_:-]{1,150}$/i;
const sessionIdFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isWorkoutDetail(view: View, value: string) {
  return (view === 'Today' || view === 'Calendar' || view === 'Progress' || view === 'Training' || view === 'Workout setup')
    && value.length <= 300 && /^(?:forth\.(?:session|approved-plan)\.|intervals\/|cloud-plan\/).+/.test(value);
}

export function isRouteDate(value: string) {
  if (value < '0001-01-01' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = Date.parse(value);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value;
}

export function destinationFor(pathname: string, search = ''): Destination {
  const path = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const parameters = new URLSearchParams(search);
  const date = parameters.get('date') ?? '';
  if (path === '/lifestyle') {
    return isRouteDate(date) ? { view: 'Calendar', day: date } : { view: 'Today', section: 'habits' };
  }
  if (path === '/profile') return { view: 'Settings', section: 'account' };
  if (path === '/training/endurance') return { view: 'Training', section: 'endurance' };
  const view = (Object.keys(paths) as View[]).find(name => paths[name] === path) ?? 'Today';
  const section = parameters.get('section') ?? '';
  if (view === 'Settings' && section === 'notifications') return { view: 'Today', section: 'supplements' };
  if (view === 'Settings' && section === 'together-privacy') return { view: 'Together' };
  const workout = parameters.get('workout') ?? '';
  const exercise = parameters.get('exercise') ?? '';
  const sessionId = parameters.get('session') ?? '';
  return {
    view,
    ...(view === 'Training' && section === 'library' && exerciseIdFormat.test(exercise) ? { exercise } : {}),
    ...(isWorkoutDetail(view, workout) ? { workout } : {}),
    ...(view === 'Workout summary' && sessionIdFormat.test(sessionId) ? { sessionId: sessionId.toLowerCase() } : {}),
    ...((view === 'Calendar' || view === 'Progress') && isRouteDate(date) ? { day: date } : {}),
    ...(sections[view]?.includes(section) ? { section } : {}),
  };
}

export function destinationHref(destination: Destination) {
  const { view, day, section, sessionId, workout, exercise } = destination;
  const search = new URLSearchParams();
  if ((view === 'Calendar' || view === 'Progress') && day && isRouteDate(day)) search.set('date', day);
  if (workout && isWorkoutDetail(view, workout)) search.set('workout', workout);
  if (view === 'Workout summary' && sessionId && sessionIdFormat.test(sessionId)) search.set('session', sessionId.toLowerCase());
  if (section && sections[view]?.includes(section)) search.set('section', section);
  if (view === 'Training' && section === 'library' && exercise && exerciseIdFormat.test(exercise)) search.set('exercise', exercise);
  return paths[view] + (search.size ? '?' + search : '');
}
