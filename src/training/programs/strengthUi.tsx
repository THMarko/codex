import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './strength-session.css';

export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

export function StrengthShell({ children, footer, step = 'active', backwards, back }: {
  children: ReactNode; footer?: ReactNode; step?: string; backwards?: boolean; back?: () => void;
}) {
  const shell = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const element = shell.current;
    if (!viewport || !element) return;
    const fit = () => {
      // Safari can shrink and pan only the visual viewport when it opens the keyboard.
      if (viewport.scale !== 1) {
        element.style.removeProperty('--strength-viewport-height');
        element.style.removeProperty('--strength-viewport-top');
        return;
      }
      element.style.setProperty('--strength-viewport-height', `${viewport.height}px`);
      element.style.setProperty('--strength-viewport-top', `${viewport.offsetTop}px`);
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, []);

  return <main className="strength-session" ref={shell}>
    <div className="strength-scroll" key={step}>
      <div className="strength-content" data-step={step} data-backwards={backwards || undefined}>
        {back && <button type="button" className="strength-back" aria-label="Back" onClick={back}>‹</button>}
        {children}
      </div>
    </div>
    {footer && <div className="strength-footer"><div>{footer}</div></div>}
  </main>;
}

export function formatStrengthTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return [Math.floor(seconds / 60), String(seconds % 60).padStart(2, '0')].join(':');
}

export const finishHoldMs = 3000;

export function HoldFinish({ finish, disabled }: { finish: () => void; disabled?: boolean }) {
  return <HoldAction label="Finish" onHold={finish} disabled={disabled} />;
}

export function HoldAction({ label, onHold, disabled }: { label: string; onHold: () => void; disabled?: boolean }) {
  const hold = useRef<{ start: number; pointer?: number; key?: string; timer: number; frame: number } | null>(null);
  const [progress, setProgress] = useState(0);
  const action = useRef(onHold);
  action.current = onHold;

  function cancel() {
    const current = hold.current;
    if (!current) return;
    hold.current = null;
    window.clearTimeout(current.timer);
    cancelAnimationFrame(current.frame);
    setProgress(0);
  }

  useEffect(() => {
    window.addEventListener('blur', cancel);
    function onVisibility() { if (document.hidden) cancel(); }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', onVisibility);
      cancel();
    };
  }, []);

  useEffect(() => { if (disabled) cancel(); }, [disabled]);

  function begin(input: { pointer?: number; key?: string }) {
    if (hold.current || disabled) return;
    const start = performance.now();
    function draw(now: number) {
      if (!hold.current) return;
      setProgress(Math.min(1, (now - start) / finishHoldMs));
      if (now - start < finishHoldMs) hold.current.frame = requestAnimationFrame(draw);
    }
    function complete() {
      if (!hold.current || document.hidden || !document.hasFocus()) { cancel(); return; }
      const remaining = finishHoldMs - (performance.now() - start);
      if (remaining > 0) { hold.current.timer = window.setTimeout(complete, remaining); return; }
      cancelAnimationFrame(hold.current.frame);
      hold.current = null;
      setProgress(1);
      action.current();
    }
    hold.current = { ...input, start, timer: window.setTimeout(complete, finishHoldMs), frame: requestAnimationFrame(draw) };
  }

  return <button type="button" className="strength-hold" disabled={disabled} aria-label={`Hold ${label} for 3 seconds`}
    onContextMenu={event => event.preventDefault()} onClick={event => event.preventDefault()}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      if (event.pointerType === 'touch') event.currentTarget.setPointerCapture(event.pointerId);
      begin({ pointer: event.pointerId });
    }}
    onPointerMove={event => {
      if (hold.current?.pointer !== event.pointerId) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) cancel();
    }}
    onPointerLeave={cancel} onPointerUp={cancel} onLostPointerCapture={cancel} onPointerCancel={cancel} onBlur={cancel}
    onKeyDown={event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) begin({ key: event.key });
    }} onKeyUp={event => { if (hold.current?.key === event.key) cancel(); }}>
    <span aria-hidden="true" className="strength-hold-fill" style={{ transform: `scaleX(${progress})` }} />
    <span>{progress > 0 && progress < 1 ? 'Hold ' + (3 * (1 - progress)).toFixed(1) + 's' : label}</span>
  </button>;
}

export function FinishDialog({ incomplete, confirm, resume }: { incomplete: number; confirm: () => void; resume: () => void }) {
  return <StrengthDialog title={incomplete ? 'You left something out.' : 'Finish workout?'} close={resume}
    description={incomplete ? `${incomplete} ${incomplete === 1 ? 'exercise is' : 'exercises are'} still incomplete. Are you sure you want to finish?`
      : 'Are you sure you want to finish this session?'}>
    <button type="button" className="strength-stop" onClick={confirm}>Finish workout</button>
    <button type="button" className="strength-neutral" autoFocus onClick={resume}>Continue training</button>
  </StrengthDialog>;
}

export function StrengthDialog({ title, description, close, children }: {
  title: string; description: string; close: () => void; children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  return <dialog ref={dialog} className="strength-finish-dialog" aria-labelledby={id + '-title'} aria-describedby={id + '-info'}
    onCancel={event => { event.preventDefault(); close(); }}>
    <h2 id={id + '-title'}>{title}</h2>
    <p id={id + '-info'}>{description}</p>
    {children}
  </dialog>;
}

export function StrengthDemo({ back }: { back: () => void }) {
  const [complete, setComplete] = useState(false);
  const [state, setState] = useState<'active' | 'confirm' | 'summary'>('active');
  return <StrengthShell back={back} footer={state === 'summary'
    ? <button className="strength-next" onClick={() => setState('active')}>Return to preview</button>
    : <HoldFinish key={state} finish={() => setState('confirm')} />}>
    <h1>{state === 'summary' ? 'Session complete.' : 'Workout testing preview'}</h1>
    <p>Simulated session</p>
    <label><input type="checkbox" role="switch" checked={complete} onChange={event => setComplete(event.target.checked)} />All exercises completed</label>
    <p>{complete ? '4 of 4 exercises · 12 of 12 sets' : '2 of 4 exercises · 7 of 12 sets'}</p>
    <progress aria-label="Workout progress" max={4} value={complete ? 4 : 2} />
    {state === 'confirm' && <FinishDialog incomplete={complete ? 0 : 2}
      confirm={() => setState('summary')} resume={() => setState('active')} />}
  </StrengthShell>;
}
