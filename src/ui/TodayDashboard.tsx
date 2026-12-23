import { useEffect, useRef, useState, type ReactNode } from 'react';
import { userStorage, userStorageChanged } from '../sync/storage';
import { GlassCheck, GlassDialog, closeGlassDialog, openGlassDialog } from '../ui/Glass';

const blocks = ['focus', 'activity', 'habits'] as const;
type Block = typeof blocks[number];
const labels: Record<Block, string> = { focus: "Today's Focus", activity: 'Weekly activity, Weight and Next workout', habits: 'Daily habits' };
const compact = '(max-width: 660px)';

function preferences(key: string): { order: Block[]; hidden: Block[] } {
  try {
    const value = JSON.parse(userStorage.getItem(key) ?? 'null');
    if (value && Array.isArray(value.order) && value.order.length === blocks.length
      && blocks.every(block => value.order.includes(block)) && Array.isArray(value.hidden)) {
      return { order: value.order, hidden: blocks.filter(block => block !== 'activity' && value.hidden.includes(block)) };
    }
  } catch { /* Use defaults when preferences cannot be read. */ }
  return { order: [...blocks], hidden: [] };
}

export default function TodayDashboard({ panels, log, weigh }: {
  panels: Record<Block, ReactNode>; log: (origin: HTMLElement) => void; weigh: (origin: HTMLElement) => void;
}) {
  const [onPhone, setOnPhone] = useState(() => matchMedia(compact).matches);
  const key = 'forth.today-layout.' + (onPhone ? 'mobile' : 'desktop');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const editor = useRef<HTMLDialogElement>(null);
  const { order, hidden } = preferences(key);
  useEffect(() => {
    const media = matchMedia(compact);
    function resize() { setOnPhone(media.matches); }
    function refresh() { setRevision(value => value + 1); }
    media.addEventListener('change', resize);
    window.addEventListener(userStorageChanged, refresh);
    return () => {
      media.removeEventListener('change', resize);
      window.removeEventListener(userStorageChanged, refresh);
    };
  }, []);
  function save(next: { order: Block[]; hidden: Block[] } | null) {
    try {
      if (next) userStorage.setItem(key, JSON.stringify(next));
      else userStorage.removeItem(key);
      setError('');
      setRevision(revision + 1);
    } catch { setError('Could not save this layout.'); }
  }
  function move(index: number, offset: number) {
    const next = [...order];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    save({ order: next, hidden });
  }
  return <>
    <div className="today-tools">
      <details>
        <summary>Quick add</summary>
        <button type="button" aria-haspopup="dialog" onClick={event => log(event.currentTarget)}>Log workout</button>
        <button type="button" aria-haspopup="dialog" onClick={event => weigh(event.currentTarget)}>Add weight</button>
      </details>
      <button type="button" className="feature-shortcut" aria-haspopup="dialog" onClick={event => {
        setError('');
        openGlassDialog(editor.current, event.currentTarget);
      }}>Customize Today</button>
    </div>
    {order.map(block => hidden.includes(block) || !panels[block] ? null : (
      <div key={block} className={'today-group today-' + block}>{panels[block]}</div>
    ))}
    <GlassDialog ref={editor} className="weight-dialog" aria-labelledby="today-layout-title">
      <h2 id="today-layout-title">Customize Today</h2>
      <p>{onPhone ? 'Mobile layout' : 'Desktop layout'}</p>
      <ul className="today-layout-list">{order.map((block, index) => (
        <li key={block}>
          <span>{labels[block]}</span>
          {block !== 'activity' && <label>
            <GlassCheck checked={!hidden.includes(block)} aria-label={'Show ' + labels[block]}
              onChange={event => save({ order, hidden: event.target.checked
                ? hidden.filter(item => item !== block) : [...hidden, block] })} />
          </label>}
          <button type="button" disabled={index === 0} aria-label={'Move ' + labels[block] + ' up'}
            onClick={() => move(index, -1)}>↑</button>
          <button type="button" disabled={index === order.length - 1} aria-label={'Move ' + labels[block] + ' down'}
            onClick={() => move(index, 1)}>↓</button>
        </li>
      ))}</ul>
      {error && <p role="alert">{error}</p>}
      <div className="weight-actions">
        <button type="button" onClick={() => save(null)}>Restore defaults</button>
        <button type="button" onClick={() => void closeGlassDialog(editor.current)}>Done</button>
      </div>
    </GlassDialog>
  </>;
}

