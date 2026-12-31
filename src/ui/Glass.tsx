import {
  useLayoutEffect, useRef, type ComponentProps, type PointerEvent, type RefObject,
} from 'react';
import { animateElement, easeOut, originFrame, reducedMotion } from './motion';

type TileProps = Omit<ComponentProps<'button'>, 'type' | 'onPointerDown' | 'onPointerEnter' | 'onPointerUp' | 'onPointerCancel' | 'onPointerLeave'>;

export function GlassTile({ className, ...props }: TileProps) {
  function lightAt(event: PointerEvent<HTMLButtonElement>) {
    const tile = event.currentTarget;
    const bounds = tile.getBoundingClientRect();
    tile.style.setProperty('--light-x', `${event.clientX - bounds.left}px`);
    tile.style.setProperty('--light-y', `${event.clientY - bounds.top}px`);
  }
  function release(event: PointerEvent<HTMLButtonElement>) {
    delete event.currentTarget.dataset.pressed;
  }

  return <button {...props} type="button" className={['card', 'glass-tile', className].filter(Boolean).join(' ')}
    onPointerEnter={lightAt} onPointerDown={event => {
      lightAt(event);
      event.currentTarget.dataset.pressed = '';
    }} onPointerUp={release} onPointerCancel={release} onPointerLeave={release} />;
}

export function GlassCheck({ variant = 'check', ...props }: Omit<ComponentProps<'input'>, 'type'> & { variant?: 'check' | 'switch' }) {
  return <span className={`glass-check glass-check--${variant}`}>
    <input {...props} type="checkbox" />
    <span className="glass-check-face" aria-hidden="true" />
  </span>;
}

export function useRevealOnChange(ref: RefObject<HTMLElement | null>, value: string | number, kind: 'page' | 'detail' | 'value',
  origin?: RefObject<DOMRect | null>) {
  const previous = useRef(value);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (before === value || (kind === 'detail' && before === '')) return;
    const element = ref.current;
    if (!element) return;
    const trigger = origin?.current;
    if (origin) origin.current = null;
    const animation = animateElement(element, [
      kind === 'value' ? { opacity: .66 } : originFrame(element, trigger, .992),
      { transform: 'none', opacity: 1 },
    ], { duration: kind === 'value' ? 220 : 135, easing: easeOut });
    return () => animation?.cancel();
  }, [ref, value, kind, origin]);
}

export function AnimatedValue({ value }: { value: string | number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useRevealOnChange(ref, value, 'value');
  return <span ref={ref} className="animated-value">{value}</span>;
}

type DialogState = { origin?: HTMLElement; opening: Animation[]; closing?: Promise<void> };
const dialogs = new WeakMap<HTMLDialogElement, DialogState>();

function transformBetween(from: DOMRect, to: DOMRect) {
  return `translate3d(${to.left - from.left}px,${to.top - from.top}px,0) scale(${to.width / from.width},${to.height / from.height})`;
}

function placeTile(origin: HTMLElement, dialog: HTMLDialogElement, tile: HTMLElement) {
  const from = origin.getBoundingClientRect();
  const to = dialog.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height) return null;
  Object.assign(tile.style, {
    left: `${from.left - to.left}px`,
    top: `${from.top - to.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    borderRadius: getComputedStyle(origin).borderRadius,
  });
  return { from, transform: transformBetween(from, to) };
}

export function openGlassDialog(dialog: HTMLDialogElement | null, origin?: HTMLElement) {
  if (!dialog || dialog.open) return;
  const focused = document.activeElement;
  if (!origin && focused instanceof HTMLElement && focused !== document.body) origin = focused;
  const state: DialogState = { origin, opening: [] };
  dialogs.set(dialog, state);
  // Keep the dialog on the browser's top layer for native focus and Escape handling.
  dialog.showModal();
  if (reducedMotion()) return;

  const surface = dialog.querySelector<HTMLElement>('.glass-dialog-surface')!;
  const content = dialog.querySelector<HTMLElement>('.glass-dialog-content')!;
  const tile = dialog.querySelector<HTMLElement>('.glass-dialog-tile');
  const geometry = origin && tile && placeTile(origin, dialog, tile);
  if (geometry) {
    // The card-sized layer expands with transforms while the static screen fades in behind it.
    const animations = [
      animateElement(tile, [
        { transform: 'none', opacity: 1 },
        { offset: .34, opacity: .85 },
        { transform: geometry.transform, opacity: 0 },
      ], { duration: 175, easing: easeOut, fill: 'backwards' }),
      animateElement(surface, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 135, delay: 20, easing: easeOut, fill: 'backwards',
      }),
      animateElement(content, [
        { opacity: 0, transform: 'translate3d(0,9px,0)' },
        { opacity: 1, transform: 'none' },
      ], { duration: 120, delay: 30, easing: easeOut, fill: 'backwards' }),
    ];
    state.opening = animations.filter((animation): animation is Animation => !!animation);
  } else {
    const animation = animateElement(dialog, [
      originFrame(dialog, origin),
      { transform: 'none', opacity: 1 },
    ], { duration: 145, easing: easeOut, fill: 'backwards' });
    if (animation) state.opening = [animation];
  }
}

function motionFrame(element: HTMLElement): Keyframe {
  const style = getComputedStyle(element);
  return { transform: style.transform, opacity: style.opacity };
}

export async function closeGlassDialog(dialog: HTMLDialogElement | null) {
  if (!dialog?.open) return;
  const state = dialogs.get(dialog) ?? { opening: [] };
  if (state.closing) return state.closing;

  const content = dialog.querySelector<HTMLElement>('.glass-dialog-content')!;
  const surface = dialog.querySelector<HTMLElement>('.glass-dialog-surface')!;
  const tile = dialog.querySelector<HTMLElement>('.glass-dialog-tile');
  const origin = state.origin?.isConnected ? state.origin : undefined;
  const dialogStart = motionFrame(dialog);
  const destination = originFrame(dialog, origin);
  const surfaceOpacity = origin && getComputedStyle(surface).opacity;
  const contentStart = origin && motionFrame(content);
  const tileOpacity = origin && tile ? Number(getComputedStyle(tile).opacity) : 0;
  const visibleTile = tileOpacity > 0 ? tile?.getBoundingClientRect() : undefined;
  state.opening.forEach(animation => animation.cancel());
  const geometry = origin && tile && placeTile(origin, dialog, tile);
  dialog.dataset.closing = '';
  content.inert = true;

  const animations = contentStart && geometry ? [
    animateElement(tile, [
      { transform: visibleTile ? transformBetween(geometry.from, visibleTile) : geometry.transform, opacity: tileOpacity },
      { offset: .58, opacity: Math.max(.35, tileOpacity) },
      { transform: 'none', opacity: 1 },
    ], { duration: 115, easing: easeOut, fill: 'forwards' }),
    animateElement(surface, [{ opacity: surfaceOpacity ?? 1 }, { opacity: 0 }], {
      duration: 100, easing: easeOut, fill: 'forwards',
    }),
    animateElement(content, [contentStart, { opacity: 0, transform: 'translate3d(0,7px,0)' }], {
      duration: 80, easing: easeOut, fill: 'forwards',
    }),
  ] : [animateElement(dialog, [dialogStart, { ...destination, opacity: 0 }], {
    duration: 105, easing: easeOut, fill: 'forwards',
  })];

  const active = animations.filter((animation): animation is Animation => !!animation);
  const finish = () => {
    if (dialog.open) dialog.close();
    active.forEach(animation => animation.cancel());
    content.inert = false;
    delete dialog.dataset.closing;
    dialogs.delete(dialog);
    origin?.focus({ preventScroll: true });
  };
  if (!active.length) {
    finish();
    return;
  }
  state.closing = Promise.allSettled(active.map(animation => animation.finished)).then(finish);
  dialogs.set(dialog, state);
  return state.closing;
}

type GlassDialogProps = ComponentProps<'dialog'> & { expanded?: boolean; lightOrigin?: boolean };

export function GlassDialog({ className, expanded, lightOrigin, children, onCancel, onSubmitCapture, ...props }: GlassDialogProps) {
  const classes = ['glass-dialog', expanded && 'glass-dialog--expanded', className].filter(Boolean).join(' ');
  return <dialog {...props} className={classes} onCancel={event => {
    onCancel?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    void closeGlassDialog(event.currentTarget);
  }} onSubmitCapture={event => {
    if (Object.hasOwn(event.currentTarget.dataset, 'closing')) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onSubmitCapture?.(event);
  }}>
    <span className="glass-dialog-surface" aria-hidden="true" />
    {expanded && <span className={'glass-dialog-tile' + (lightOrigin ? ' glass-dialog-tile--light' : '')} aria-hidden="true" />}
    <div className="glass-dialog-content">
      {expanded ? <div className="glass-dialog-inner">{children}</div> : children}
    </div>
  </dialog>;
}
