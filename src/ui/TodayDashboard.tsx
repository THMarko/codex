import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { userStorage, userStorageChanged } from '../sync/storage';
import { GlassCheck } from './Glass';

export const todayTiles = {
  greeting: 'Greeting', calendar: 'Calendar', workout: 'Next workout', health: 'Health metrics',
  habits: 'Daily habits', supplements: 'Vitamins and supplements', activity: 'Weekly activity', consistency: 'Habit consistency',
} as const;
export type Tile = keyof typeof todayTiles;
type Layout = { order: Tile[]; hidden: Tile[] };
const defaultOrder = Object.keys(todayTiles) as Tile[];
const layoutKey = 'forth.today-layout.mobile';
const oldBlocks: Record<string, readonly Tile[]> = {
  focus: ['greeting', 'calendar', 'workout'], activity: ['activity', 'health'], habits: ['habits', 'supplements'],
};

function isTile(key: unknown): key is Tile {
  return typeof key === 'string' && Object.hasOwn(todayTiles, key);
}

export function parseTodayLayout(raw: string | null): Layout {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (value && Array.isArray(value.order) && Array.isArray(value.hidden)) {
      if (value.version === 2) {
        return {
          order: [...new Set<Tile>([...value.order.filter(isTile), ...defaultOrder])],
          hidden: [...new Set<Tile>(value.hidden.filter(isTile))],
        };
      }
      if (value.order.length === 3 && Object.keys(oldBlocks).every(block => value.order.includes(block))) {
        return {
          order: [...value.order.flatMap((block: string) => oldBlocks[block]), 'consistency'],
          hidden: value.hidden.filter((block: string) => block !== 'activity')
            .flatMap((block: string) => Object.hasOwn(oldBlocks, block) ? oldBlocks[block] : []),
        };
      }
    }
  } catch { /* Use the default layout for unreadable lines. */ }
  return { order: [...defaultOrder], hidden: [] };
}

function subscribe(listener: () => void) {
  window.addEventListener(userStorageChanged, listener);
  return () => window.removeEventListener(userStorageChanged, listener);
}

function currentLayout() {
  try { return userStorage.getItem(layoutKey); }
  catch { return null; }
}

function useTodayLayout() {
  return parseTodayLayout(useSyncExternalStore(subscribe, currentLayout));
}

export function TodayLayoutEditor() {
  const { order, hidden } = useTodayLayout();
  const [error, setError] = useState('');

  function save(next: Layout | null) {
    try {
      if (next) userStorage.setItem(layoutKey, JSON.stringify({ version: 2, ...next }));
      else userStorage.removeItem(layoutKey);
      setError('');
    } catch { setError('Could not save the Today layout.'); }
  }

  function move(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target], next[index]];
    save({ order: next, hidden });
  }

  return <div className="today-layout-editor">
    <h3>Customize Today</h3>
    <ul className="today-layout-list">{order.map((tile, index) => <li key={tile}>
      <label>
        <GlassCheck checked={!hidden.includes(tile)} aria-label={'Show ' + todayTiles[tile]}
          onChange={event => save({ order, hidden: event.target.checked
            ? hidden.filter(item => item !== tile) : [...hidden, tile] })} />
        <span>{todayTiles[tile]}</span>
      </label>
      <button type="button" disabled={index === 0} aria-label={'Move ' + todayTiles[tile] + ' up'}
        onClick={() => move(index, -1)}>↑</button>
      <button type="button" disabled={index === order.length - 1} aria-label={'Move ' + todayTiles[tile] + ' down'}
        onClick={() => move(index, 1)}>↓</button>
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="goal-add" onClick={() => save(null)}>Restore default layout</button>
  </div>;
}

export default function TodayDashboard({ panels, compact, section, log, weigh, openSettings, dayline }: {
  dayline: (tiles: readonly Tile[], defaultLayout: boolean) => ReactNode; panels: Record<Tile, ReactNode>; compact: boolean; section?: string;
  log: (origin: HTMLElement) => void; weigh: (origin: HTMLElement) => void; openSettings: () => void;
}) {
  const layout = useTodayLayout();
  const visible = compact ? layout.order.filter(tile => !layout.hidden.includes(tile) || tile === section) : defaultOrder;
  if (section === 'supplements' || section === 'habits') return <>
    {[section, section === 'supplements' ? 'habits' : 'supplements'].map(tile =>
      <div key={tile} id={tile} tabIndex={-1}>{panels[tile as Tile]}</div>)}
  </>;
  const defaultLayout = !compact || (!layout.hidden.length && layout.order.every((tile, i) => tile === defaultOrder[i]));
  const combined = (tile: Tile) => ['calendar', 'workout', 'habits', 'supplements'].includes(tile);
  const first = visible.find(combined);
  return <>
    {visible.map(tile => {
      if (tile === first) return <div key="dayline">{dayline(visible, defaultLayout)}</div>;
      if (combined(tile) || (defaultLayout && tile !== 'health')) return null;
      return <div key={tile} data-today-tile={tile} className={'today-tile today-tile-' + tile}>{panels[tile]}</div>;
    })}
    <div className="today-tools">
      {(!first || visible.includes('health')) && <details>
        <summary>Quick add</summary>
        {!first && <button type="button" aria-haspopup="dialog" onClick={event => log(event.currentTarget)}>Log completed workout</button>}
        {visible.includes('health') && <button type="button" aria-haspopup="dialog"
          onClick={event => weigh(event.currentTarget)}>Add weight</button>}
      </details>}
      {compact && visible.length === 0 &&
        <button type="button" className="feature-shortcut" onClick={openSettings}>Show Today tiles</button>}
    </div>
  </>;
}

