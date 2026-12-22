import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { attachNavigationGesture } from './ui/navigationGesture';
import { completionFeedback } from './ui/motion';
import './navigation.css';

const items = [
  {
    name: 'Today',
    icon: <>
      <rect x="3" y="3" width="8" height="11" rx="2" />
      <rect x="14" y="3" width="7" height="6" rx="2" />
      <rect x="14" y="12" width="7" height="9" rx="2" />
      <path d="M4 18h6m-6 3h6" />
    </>,
  },
  {
    name: 'Calendar',
    icon: <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7.5 3v4m9-4v4M3 10h18m-13 5h3" />
    </>,
  },
  {
    name: 'Training',
    icon: <g transform="rotate(-32 12 12)">
      <rect x="4" y="6" width="4" height="12" rx="1.4" />
      <rect x="16" y="6" width="4" height="12" rx="1.4" />
      <path d="M8 12h8M2 10v4m20-4v4" />
    </g>,
  },
  {
    name: 'Progress',
    icon: <path d="M3 4v16h18M6.5 15.5l4.5-5 3.5 2.5 6-7M16.5 6H21v4.5" />,
  },
  {
    name: 'Lifestyle',
    icon: <>
      <path d="M19.8 3.8c-6.7 0-13.7 1.7-15 7.6-.9 4.1 1.8 7.2 5.7 7.2 6.5 0 9.3-7 9.3-14.8Z" />
      <path d="M3.5 21c1.6-4.7 4.9-8.2 10.1-11.5" />
    </>,
  },
] as const;

export type View = typeof items[number]['name'];
export const views = items.map(item => item.name);

type NavigationProps = {
  active: View;
  onNavigate: (view: View) => void;
};

function TabContents({ name, icon }: { name: View; icon: ReactNode }) {
  return <>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
      strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {icon}
    </svg>
    <span>{name}</span>
  </>;
}

export default function Navigation({ active, onNavigate }: NavigationProps) {
  const index = views.indexOf(active);
  const track = useRef<HTMLDivElement>(null);
  const control = useRef<ReturnType<typeof attachNavigationGesture>>(null);
  const route = useRef({ active, index, onNavigate });

  useLayoutEffect(() => {
    route.current = { active, index, onNavigate };
    control.current?.setActive(index);
  }, [active, index, onNavigate]);

  function activate(next: View) {
    if (next === route.current.active) return;
    completionFeedback();
    route.current.onNavigate(next);
  }

  useLayoutEffect(() => {
    if (!track.current) return;
    const navigation = attachNavigationGesture(track.current, route.current.index, index => activate(views[index]));
    control.current = navigation;
    return () => {
      navigation.dispose();
      control.current = null;
    };
  }, []);

  return <nav className="app-nav" aria-label="Main navigation">
    <div ref={track} className="app-nav-track" style={{ '--tab-count': views.length, '--tab-active': index } as CSSProperties}>
      <span className="app-nav-selection" aria-hidden="true" />
      {items.map(({ name, icon }) =>
        <button key={name} type="button" className="app-nav-item"
          aria-current={active === name ? 'page' : undefined} onClick={() => activate(name)}>
          <span className="app-nav-content"><TabContents name={name} icon={icon} /></span>
          <span className="app-nav-highlight" aria-hidden="true"><TabContents name={name} icon={icon} /></span>
        </button>)}
    </div>
  </nav>;
}
