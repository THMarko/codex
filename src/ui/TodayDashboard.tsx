import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react';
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
          order: [...new Set<Tile>(['greeting', ...value.order.filter(isTile), ...defaultOrder])],
          hidden: [...new Set<Tile>(value.hidden.filter(isTile))],
        };
      }
      if (value.order.length === 3 && Object.keys(oldBlocks).every(block => value.order.includes(block))) {
        return {
          order: [...new Set<Tile>(['greeting', ...value.order.flatMap((block: string) => oldBlocks[block]), 'consistency'])],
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
  const [marker, setMarker] = useState<{ from: number; to: number } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const drag = useRef<{ pointer: number; from: number; to: number; start: number; y: number; frame: number } | null>(null);
  useEffect(() => () => { if (drag.current) cancelAnimationFrame(drag.current.frame); }, []);

  function save(next: Layout | null) {
    try {
      if (next) userStorage.setItem(layoutKey, JSON.stringify({ version: 2, ...next }));
      else userStorage.removeItem(layoutKey);
      setError('');
    } catch { setError('Could not save the Today layout.'); }
  }

  function move(from: number, to: number) {
    if (from < 1 || to < 1 || to >= order.length || from === to) return;
    const next = [...order];
    const [tile] = next.splice(from, 1);
    next.splice(to, 0, tile);
    save({ order: next, hidden });
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, from: number) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, from, to: from, start: event.clientY, y: event.clientY, frame: 0 };
    function track() {
      const current = drag.current;
      if (!current) return;
      if (Math.abs(current.y - current.start) >= 5 || current.to !== current.from) {
        const edge = 68;
        if (current.y < edge) window.scrollBy(0, -9);
        if (current.y > window.innerHeight - edge) window.scrollBy(0, 9);
        const rows = Array.from(list.current?.children ?? []);
        const boundary = rows.findIndex(row => {
          const bounds = row.getBoundingClientRect();
          return current.y < bounds.top + bounds.height / 2;
        });
        current.to = boundary === -1 ? order.length - 1 : Math.max(1, boundary > from ? boundary - 1 : boundary);
        setMarker(previous => previous?.to === current.to ? previous : { from, to: current.to });
      }
      current.frame = requestAnimationFrame(track);
    }
    drag.current.frame = requestAnimationFrame(track);
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>, drop: boolean) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    cancelAnimationFrame(current.frame);
    drag.current = null;
    setMarker(null);
    if (drop) move(current.from, current.to);
  }

  return <div className="today-layout-editor">
    <h3>Customize Today</h3>
    <ul className="today-layout-list" ref={list}>{order.map((tile, index) => <li key={tile}
      data-grabbed={marker?.from === index || undefined}
      data-drop={marker?.to === index && marker.from !== index ? marker.from < index ? 'after' : 'before' : undefined}>
      <label>
        <GlassCheck checked={!hidden.includes(tile)} aria-label={'Show ' + todayTiles[tile]}
          onChange={event => save({ order, hidden: event.target.checked
            ? hidden.filter(item => item !== tile) : [...hidden, tile] })} />
        <span>{todayTiles[tile]}</span>
      </label>
      {tile === 'greeting' ? <small>Fixed</small> : <button type="button" className="today-layout-grip"
        aria-label={'Reorder ' + todayTiles[tile]} aria-keyshortcuts="ArrowUp ArrowDown"
        onPointerDown={event => startDrag(event, index)}
        onPointerMove={event => {
          if (drag.current?.pointer === event.pointerId) drag.current.y = event.clientY;
        }}
        onPointerUp={event => finishDrag(event, true)} onPointerCancel={event => finishDrag(event, false)}
        onLostPointerCapture={event => finishDrag(event, false)}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
        }}><span aria-hidden="true">⠿</span></button>}
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="goal-add" onClick={() => save(null)}>Restore default layout</button>
  </div>;
}

export default function TodayDashboard({ panels, compact, section, weigh, openSettings, dayline }: {
  dayline: (tiles: readonly Tile[], defaultLayout: boolean) => ReactNode; panels: Record<Tile, ReactNode>; compact: boolean; section?: string;
  weigh: (origin: HTMLElement) => void; openSettings: () => void;
}) {
  const layout = useTodayLayout();
  const visible = layout.order.filter(tile => !layout.hidden.includes(tile) || tile === section);
  if (section === 'supplements' || section === 'habits') return <>
    {[section, section === 'supplements' ? 'habits' : 'supplements'].map(tile =>
      <div key={tile} id={tile} tabIndex={-1}>{panels[tile as Tile]}</div>)}
  </>;
  const defaultLayout = !layout.hidden.length && layout.order.every((tile, index) => tile === defaultOrder[index]);
  const combined = (tile: Tile) => tile === 'calendar' || tile === 'workout' || tile === 'habits' || tile === 'supplements';
  const groups: Tile[][] = defaultLayout ? [['greeting'], ['calendar', 'workout', 'habits', 'supplements'], ['health']] : [];
  if (!defaultLayout) for (const tile of visible) {
    const previous = groups.at(-1);
    if (combined(tile) && previous && combined(previous[0])) previous.push(tile);
    else groups.push([tile]);
  }
  const content = <>
    {groups.map(group => {
      const tile = group[0];
      return combined(tile) ? <div key={tile} className="today-timeline">{dayline(group, defaultLayout)}</div>
        : <div key={tile} data-today-tile={tile} className={'today-tile today-tile-' + tile}>{panels[tile]}</div>;
    })}
    {(visible.includes('health') || compact && !visible.length) && <div className="today-tools">
      {visible.includes('health') && <details>
        <summary>Quick add</summary>
        <div className="glass-disclosure-content">
          <button type="button" aria-haspopup="dialog" onClick={event => weigh(event.currentTarget)}>Add weight</button>
        </div>
      </details>}
      {compact && !visible.length &&
        <button type="button" className="feature-shortcut" onClick={openSettings}>Show Today tiles</button>}
    </div>}
  </>;
  return defaultLayout ? content : <div className="today-custom-layout">{content}</div>;
}
