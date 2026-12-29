import { useEffect, useRef, useState } from 'react';
import { talkToFitSlug } from './catalog';
import type { ExercisePlayer, Sex } from './talktofit-player';

const data = 'https://raw.githubusercontent.com/cihataykas/talktofit-3d-exercises/61230a8e997d0199d31db7978fc77ba22f13c1dd/data';
const noShares: number[] = [];

export function ExerciseDemo({ exerciseId, name, shares = noShares }: {
  exerciseId: string; name: string; shares?: number[];
}) {
  const id = talkToFitSlug(exerciseId);
  const [open, setOpen] = useState(false);
  if (!id) return null;

  return <details className="exercise-demo" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>3D demonstration</summary>
    {open && <DemoCanvas key={id} id={id} name={name} shares={shares} />}
  </details>;
}

function DemoCanvas({ id, name, shares }: { id: string; name: string; shares: number[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<ExercisePlayer | null>(null);
  const [body, setBody] = useState<Sex>('female');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let cancelled = false;
    let viewer: ExercisePlayer | undefined;
    void import('./talktofit-player').then(async ({ ExercisePlayer }) => {
      if (cancelled) return;
      viewer = new ExercisePlayer(element, { data, accent: '#90c9ff', background: '#171b22' });
      player.current = viewer;
      viewer.pause();
      await viewer.load(id, body, shares);
      if (!cancelled) setState('ready');
    }).catch(() => {
      if (cancelled) return;
      viewer?.dispose();
      viewer = undefined;
      player.current = null;
      setState('failed');
    });

    return () => {
      cancelled = true;
      viewer?.dispose();
      player.current = null;
    };
  }, [id, body, shares, attempt]);

  function togglePlayback() {
    if (!player.current) return;
    if (playing) player.current.pause();
    else player.current.play();
    setPlaying(!playing);
  }

  function prepareLoad() {
    setPlaying(false);
    setState('loading');
  }

  return <>
    <canvas key={body + ':' + attempt} ref={canvas} aria-label={name + ' in three dimensions'} hidden={state === 'failed'} />
    {state === 'loading' && <p role="status">Loading the 3D demonstration…</p>}
    {state === 'failed' && <p role="status">The 3D view requires a connection and WebGL.</p>}
    <div className="strength-actions">
      {state === 'ready' && <button type="button" className="goal-add" onClick={togglePlayback}>{playing ? 'Pause animation' : 'Play animation'}</button>}
      {state === 'failed' && <button type="button" className="goal-add" onClick={() => { prepareLoad(); setAttempt(value => value + 1); }}>Retry 3D</button>}
      <label>Body model<select value={body} onChange={event => { prepareLoad(); setBody(event.currentTarget.value as Sex); }}>
        <option value="female">Female</option><option value="male">Male</option>
      </select></label>
    </div>
    <p className="exercise-status"><a href="/talktofit-LICENSE.txt">TalktoFit MIT license</a>{' · '}
      <a href="/talktofit-gym3d-LICENSE.txt">gym3d MIT license</a></p>
  </>;
}
