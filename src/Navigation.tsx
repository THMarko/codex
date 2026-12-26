import { useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { destinationHref, primaryViews, type PrimaryView } from './navigation/routes';
import { attachNavigationGesture } from './ui/navigationGesture';
import { completionFeedback } from './ui/motion';
import './navigation.css';

const items = [
  {
    name: 'Today',
    icon: <path d="M3 10.5 12 3l9 7.5M5 9.5V21h5v-6h4v6h5V9.5" />,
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
    name: 'Together',
    icon: <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 21v-2.5a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V21M17 4a3 3 0 0 1 0 6m1 4.5a4 4 0 0 1 3 4V21" />
    </>,
  },
] as const;

type NavigationProps = {
  active: PrimaryView;
  compact: boolean;
  onNavigate: (view: PrimaryView) => void;
};

function TabContents({ name, icon }: { name: PrimaryView; icon: ReactNode }) {
  return <>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
      strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {icon}
    </svg>
    <span>{name}</span>
  </>;
}

export default function Navigation({ active, compact, onNavigate }: NavigationProps) {
  const index = primaryViews.indexOf(active);
  const track = useRef<HTMLDivElement>(null);
  const control = useRef<ReturnType<typeof attachNavigationGesture>>(null);
  const route = useRef({ active, index, onNavigate });

  useLayoutEffect(() => {
    route.current = { active, index, onNavigate };
    control.current?.setActive(index);
  }, [active, index, onNavigate]);

  function activate(next: PrimaryView) {
    if (next === route.current.active) return;
    completionFeedback();
    route.current.onNavigate(next);
  }

  useLayoutEffect(() => {
    if (!track.current) return;
    const navigation = attachNavigationGesture(track.current, route.current.index, index => activate(primaryViews[index]));
    control.current = navigation;
    return () => {
      navigation.dispose();
      control.current = null;
    };
  }, [compact]);

  function open(event: MouseEvent<HTMLAnchorElement>, next: PrimaryView) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    activate(next);
  }

  return <nav className={compact ? 'app-nav' : 'app-sidebar'} aria-label="Main navigation">
    <div ref={compact ? track : undefined} className={compact ? 'app-nav-track' : 'app-sidebar-links'}
      style={compact ? { '--tab-count': primaryViews.length, '--tab-active': index } as CSSProperties : undefined}>
      {compact && <span className="app-nav-selection" aria-hidden="true" />}
      {items.map(({ name, icon }) =>
        <a key={name} href={destinationHref({ view: name })} className="app-nav-item" draggable={false}
          aria-current={active === name ? 'page' : undefined} onClick={event => open(event, name)}>
          <span className="app-nav-content"><TabContents name={name} icon={icon} /></span>
          {compact && <span className="app-nav-highlight" aria-hidden="true"><TabContents name={name} icon={icon} /></span>}
        </a>)}
    </div>
  </nav>;
}
