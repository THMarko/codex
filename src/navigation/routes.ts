export const primaryViews = ['Today', 'Training', 'Progress', 'Together'] as const;
export type PrimaryView = typeof primaryViews[number];
export type View = PrimaryView | 'Calendar' | 'Settings' | 'Gym';
export type Destination = { view: View; day?: string; section?: string };

const paths: Record<View, string> = {
  Today: '/', Training: '/training', Progress: '/progress', Together: '/together',
  Calendar: '/calendar', Settings: '/settings', Gym: '/gym',
};

const sections: Partial<Record<View, readonly string[]>> = {
  Today: ['habits', 'supplements'],
  Training: ['training-profile', 'training-goals', 'strength-goals'],
  Progress: ['habit-consistency'],
  Settings: ['appearance', 'training', 'notifications', 'integrations', 'together-privacy', 'account'],
};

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
  if (path === '/training/endurance') return { view: 'Training' };
  const view = (Object.keys(paths) as View[]).find(name => paths[name] === path) ?? 'Today';
  const section = parameters.get('section') ?? '';
  return {
    view,
    ...((view === 'Calendar' || view === 'Progress') && isRouteDate(date) ? { day: date } : {}),
    ...(sections[view]?.includes(section) ? { section } : {}),
  };
}

export function destinationHref(destination: Destination) {
  const { view, day, section } = destination;
  const search = new URLSearchParams();
  if ((view === 'Calendar' || view === 'Progress') && day && isRouteDate(day)) search.set('date', day);
  if (section && sections[view]?.includes(section)) search.set('section', section);
  return paths[view] + (search.size ? '?' + search : '');
}
