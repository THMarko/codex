export const spring = 'cubic-bezier(.2, .8, .26, 1.06)';
export const easeOut = 'cubic-bezier(.2, .65, .26, 1)';
export const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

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
