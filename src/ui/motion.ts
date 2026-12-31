export const spring = 'cubic-bezier(.2, .8, .26, 1.06)';
export const easeOut = 'cubic-bezier(.2, .65, .26, 1)';
export const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

export function originFrame(element: HTMLElement, origin?: HTMLElement | DOMRect | null, scale = .98): Keyframe {
  const from = origin instanceof HTMLElement ? (origin.isConnected ? origin.getBoundingClientRect() : undefined) : origin;
  const to = element.getBoundingClientRect();
  if (!from?.width || !from.height || !to.width || !to.height ||
    from.bottom <= 0 || from.top >= innerHeight || from.right <= 0 || from.left >= innerWidth) {
    return { opacity: .78 };
  }
  const limit = (value: number) => Math.max(-12, Math.min(12, value));
  const x = limit(from.left + from.width / 2 - to.left - to.width / 2);
  const y = limit(from.top + from.height / 2 - to.top - to.height / 2);
  return { transform: `translate3d(${x}px,${y}px,0) scale(${scale})`, opacity: .78 };
}

export function reducedMotion() {
  return window.matchMedia(reducedMotionQuery).matches;
}

export function animateElement(element: Element | null, frames: Keyframe[], options: KeyframeAnimationOptions) {
  if (!element || typeof element.animate !== 'function') return;
  const preference = window.matchMedia(reducedMotionQuery);
  if (preference.matches) return;
  const animation = element.animate(frames, options);
  const onChange = (event: MediaQueryListEvent) => { if (event.matches) animation.cancel(); };
  const stopListening = () => preference.removeEventListener('change', onChange);
  preference.addEventListener('change', onChange);
  void animation.finished.then(stopListening, stopListening);
  return animation;
}

export function completionFeedback() {
  if (reducedMotion() || !window.matchMedia('(pointer: coarse)').matches) return;
  try { navigator.vibrate?.(10); } catch { /* Haptics are optional. */ }
}
