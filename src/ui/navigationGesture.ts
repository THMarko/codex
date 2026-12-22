import { reducedMotionQuery } from './motion';
import { clamp, gestureAxis, lensCoverage, lensGeometry, springPosition, tabPosition } from './navigationMotion';

type Pose = { position: number; stretch: number; press: number };
type Drag = {
  id: number;
  // Pointer samples and velocities are expressed in tab widths.
  left: number;
  slot: number;
  startX: number;
  startY: number;
  start: number;
  grabOffset: number;
  pointer: number;
  sampledAt: number;
  speed: number;
  claimed: boolean;
  listeners: AbortController;
};
type Settlement = { from: Pose; to: number; speed: number; startedAt: number };

const restingPose = (position: number): Pose => ({ position, stretch: 0, press: 0 });

export function attachNavigationGesture(track: HTMLElement, initial: number, select: (index: number) => void) {
  const lens = track.querySelector<HTMLElement>('.app-nav-selection')!;
  const highlights = [...track.querySelectorAll<HTMLElement>('.app-nav-highlight')];
  const last = highlights.length - 1;
  const preference = window.matchMedia(reducedMotionQuery);
  const listeners = new AbortController();
  let active = initial;
  let pose = restingPose(active);
  let drag: Drag | undefined;
  let settlement: Settlement | undefined;
  let frame = 0;
  let suppressClick = false;

  function paint(next: Pose) {
    pose = next;
    const { left, width } = lensGeometry(next.position, next.stretch, last);
    const height = 1 - .035 * next.press - .23 * next.stretch;
    lens.style.transform = `translate3d(${(left * 100).toFixed(3)}%,0,0) scale(${width.toFixed(4)},${height.toFixed(4)})`;
    for (const [index, highlight] of highlights.entries()) {
      const opacity = lensCoverage(left, width, index).toFixed(3);
      if (highlight.style.opacity !== opacity) highlight.style.opacity = opacity;
    }
  }

  function requestFrame() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function speedAt(pointer: Drag, now: number) {
    return pointer.speed * Math.exp(-Math.max(0, now - pointer.sampledAt) / 65);
  }

  function follow(pointer: Drag, now: number) {
    const position = tabPosition(pointer.pointer, pointer.start, pointer.grabOffset, last);
    const speed = preference.matches ? 0 : speedAt(pointer, now);
    const edge = Math.abs(position - clamp(position, 0, last));
    const stretch = preference.matches ? 0 : clamp(Math.abs(speed) * .013 - edge * .7, -.12, .16);
    paint({ position, stretch, press: preference.matches ? 0 : 1 });
    return Math.abs(speed) > .2;
  }

  function update(now: number) {
    frame = 0;
    if (drag?.claimed) {
      if (follow(drag, now)) requestFrame();
      return;
    }
    if (!settlement) return;
    const { from, to, speed, startedAt } = settlement;
    const elapsed = Math.max(0, now - startedAt) / 1000;
    if (elapsed >= .42 || preference.matches) {
      paint(restingPose(to));
      settlement = undefined;
      return;
    }
    paint({
      position: springPosition(from.position, to, speed, elapsed),
      stretch: springPosition(from.stretch, 0, 0, elapsed),
      press: springPosition(from.press, 0, 0, elapsed),
    });
    requestFrame();
  }

  function settle(to: number, speed = 0) {
    if (preference.matches) {
      settlement = undefined;
      paint(restingPose(to));
      return;
    }
    settlement = { from: pose, to, speed: clamp(speed, -7, 7), startedAt: performance.now() };
    requestFrame();
  }

  function sample(pointer: Drag, clientX: number, now: number) {
    const next = (clientX - pointer.left) / pointer.slot - .5;
    if (next === pointer.pointer) return;
    const elapsed = Math.max(4, now - pointer.sampledAt);
    const measured = clamp((next - pointer.pointer) * 1000 / elapsed, -18, 18);
    const weight = 1 - Math.exp(-elapsed / 24);
    pointer.speed += (measured - pointer.speed) * weight;
    pointer.pointer = next;
    pointer.sampledAt = now;
  }

  function release(pointer: Drag) {
    drag = undefined;
    pointer.listeners.abort();
    delete track.dataset.dragging;
    if (track.hasPointerCapture(pointer.id)) track.releasePointerCapture(pointer.id);
  }

  function abortDrag() {
    if (!drag) return;
    const pointer = drag;
    release(pointer);
    if (pointer.claimed) settle(active);
  }

  function move(event: PointerEvent) {
    const pointer = drag;
    if (!pointer || event.pointerId !== pointer.id) return;
    if (!pointer.claimed) {
      const axis = gestureAxis(event.clientX - pointer.startX, event.clientY - pointer.startY);
      if (axis === 'pending') return;
      suppressClick = true;
      if (axis === 'vertical') {
        release(pointer);
        return;
      }
      pointer.claimed = true;
      settlement = undefined;
      track.dataset.dragging = '';
      // Retain the horizontal gesture if the finger or mouse leaves the dock.
      try { track.setPointerCapture(pointer.id); } catch { /* Window listeners still track the pointer. */ }
    }
    sample(pointer, event.clientX, performance.now());
    requestFrame();
  }

  function end(event: PointerEvent) {
    const pointer = drag;
    if (!pointer || event.pointerId !== pointer.id) return;
    const now = performance.now();
    if (pointer.claimed) {
      sample(pointer, event.clientX, now);
      follow(pointer, now);
      const target = clamp(Math.round(pose.position), 0, last);
      release(pointer);
      settle(target, speedAt(pointer, now));
      if (target !== active) select(target);
    } else {
      // Diagonal movement that never locked an axis also shouldn't act as a tap.
      suppressClick = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) >= 10;
      release(pointer);
    }
  }

  function cancelPointer(event: PointerEvent) {
    if (drag?.id === event.pointerId) abortDrag();
  }

  function start(event: PointerEvent) {
    if (!event.isPrimary) {
      if (event.pointerType === 'touch' && drag) {
        suppressClick = true;
        abortDrag();
      }
      return;
    }
    if (event.button !== 0 || drag) return;
    suppressClick = false;
    const bounds = track.getBoundingClientRect();
    if (!bounds.width) return;
    const slot = bounds.width / highlights.length;
    const start = (event.clientX - bounds.left) / slot - .5;
    const offset = pose.position - start;
    const tracking = new AbortController();
    drag = {
      id: event.pointerId, left: bounds.left, slot, startX: event.clientX, startY: event.clientY,
      start, grabOffset: Math.abs(offset) < .5 ? offset : 0, pointer: start, sampledAt: performance.now(),
      speed: 0, claimed: false, listeners: tracking,
    };
    const options = { signal: tracking.signal, passive: true };
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', end, options);
    window.addEventListener('pointercancel', cancelPointer, options);
    window.addEventListener('blur', abortDrag, options);
    window.addEventListener('resize', abortDrag, options);
  }

  track.addEventListener('pointerdown', start, { signal: listeners.signal, passive: true });
  track.addEventListener('lostpointercapture', event => {
    if (event.target === track) cancelPointer(event);
  }, { signal: listeners.signal });
  track.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal: listeners.signal });

  paint(pose);
  return {
    setActive(index: number) {
      if (active === index) return;
      active = index;
      if (drag) abortDrag();
      if (settlement?.to !== index) settle(index);
    },
    dispose() {
      if (drag) release(drag);
      cancelAnimationFrame(frame);
      listeners.abort();
    },
  };
}
