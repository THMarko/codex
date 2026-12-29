import { useLayoutEffect, useRef, type RefObject } from 'react';
import { animateElement, easeOut, reducedMotion } from '../ui/motion';

export type WorkoutDirection = 1 | -1;
type Point = { x: number; y: number };

export function workoutEdge(x: number, width: number): WorkoutDirection | null {
  const inset = Math.min(34, width * .09);
  return x <= inset ? 1 : x >= width - inset ? -1 : null;
}
export function workoutDrag(start: Point, point: Point, direction: WorkoutDirection) {
  const horizontal = (point.x - start.x) * direction;
  const vertical = Math.abs(point.y - start.y);
  if (vertical >= 10 && vertical > Math.abs(horizontal) || horizontal <= -12) return 'cancel';
  return horizontal >= 12 && horizontal > vertical * 1.25 ? 'drag' : 'wait';
}
export function commitsWorkoutSwipe(start: Point, point: Point, direction: WorkoutDirection, width: number) {
  const horizontal = (point.x - start.x) * direction;
  return horizontal >= Math.max(54, Math.min(width * .18, 92)) && horizontal > Math.abs(point.y - start.y) * 1.12;
}

type Gesture = {
  identifier: number; direction: WorkoutDirection; start: Point; phase: 'wait' | 'drag' | 'scroll';
  offset: number; scrollTop: number; button: HTMLButtonElement | null;
};

function findTouch(list: TouchList, identifier: number) {
  return Array.from(list).find(touch => touch.identifier === identifier);
}
const pointOf = (touch: Touch): Point => ({ x: touch.clientX, y: touch.clientY });

export function useWorkoutSwipe(dialog: RefObject<HTMLDialogElement | null>, page: RefObject<HTMLElement | null>,
  enabled: boolean, canMove: (direction: WorkoutDirection) => boolean, move: (direction: WorkoutDirection, offset: number) => void) {
  const callbacks = useRef({ canMove, move });
  useLayoutEffect(() => { callbacks.current = { canMove, move }; });

  useLayoutEffect(() => {
    const element = dialog.current;
    const scroll = element?.querySelector<HTMLElement>('.glass-dialog-content');
    if (!enabled || !element || !scroll) return;
    let gesture: Gesture | null = null;
    let resetMotion: Animation | undefined;

    function undoPreview() {
      const article = page.current;
      const from = article?.style.transform;
      if (!article || !from) return;
      article.style.removeProperty('transform');
      resetMotion?.cancel();
      resetMotion = animateElement(article, [{ transform: from }, { transform: 'none' }], { duration: 180, easing: easeOut });
    }

    function start(event: TouchEvent) {
      if (event.touches.length !== 1) {
        gesture = null;
        undoPreview();
        return;
      }
      if (!element!.open || 'closing' in element!.dataset) return;
      const touch = event.touches[0];
      const bounds = element!.getBoundingClientRect();
      const direction = workoutEdge(touch.clientX - bounds.left, bounds.width);
      if (!direction || !event.cancelable) return;
      const control = event.target instanceof Element ? event.target.closest('button, a, input, select, textarea, [role="slider"]') : null;
      // Graph scrubbing and other controls retain their own touch handling.
      const button = control instanceof HTMLButtonElement && control.classList.contains('latest-workout-back') ? control : null;
      if (control && !button) return;
      // Safari can claim the edge before a pointermove arrives. Cancel this touch at its origin.
      event.preventDefault();
      resetMotion?.cancel();
      gesture = { identifier: touch.identifier, start: pointOf(touch), direction, phase: 'wait', offset: 0,
        scrollTop: scroll!.scrollTop, button };
    }

    function drag(event: TouchEvent) {
      const current = gesture;
      const touch = current && findTouch(event.touches, current.identifier);
      if (!current || !touch) return;
      if (event.cancelable) event.preventDefault();
      const point = pointOf(touch);
      if (current.phase === 'wait') {
        const next = workoutDrag(current.start, point, current.direction);
        if (next === 'wait') return;
        current.phase = next === 'drag' ? 'drag' : 'scroll';
      }
      if (current.phase === 'scroll') {
        scroll!.scrollTop = current.scrollTop + current.start.y - point.y;
        return;
      }
      const delta = Math.max(0, (point.x - current.start.x) * current.direction);
      const travel = callbacks.current.canMove(current.direction) ? Math.min(delta * .63, 130) : Math.min(delta * .14, 16);
      current.offset = current.direction * travel;
      if (page.current && !reducedMotion()) page.current.style.transform = 'translate3d(' + current.offset + 'px,0,0)';
    }

    function end(event: TouchEvent) {
      const current = gesture;
      const touch = current && findTouch(event.changedTouches, current.identifier);
      if (!current || !touch) return;
      gesture = null;
      if (event.cancelable) event.preventDefault();
      const point = pointOf(touch);
      if (current.phase === 'drag' && commitsWorkoutSwipe(current.start, point, current.direction, element!.clientWidth)) {
        page.current?.style.removeProperty('transform');
        callbacks.current.move(current.direction, reducedMotion() ? 0 : current.offset);
      } else {
        undoPreview();
        // A touch captured over the visible Back button must still support a normal tap.
        if (current.button && current.phase === 'wait' && Math.hypot(point.x - current.start.x, point.y - current.start.y) < 9
          && current.button.contains(document.elementFromPoint(point.x, point.y))) current.button.click();
      }
    }

    function cancel() {
      gesture = null;
      undoPreview();
    }

    element.addEventListener('touchstart', start, { capture: true, passive: false });
    element.addEventListener('touchmove', drag, { capture: true, passive: false });
    element.addEventListener('touchend', end, { capture: true, passive: false });
    element.addEventListener('touchcancel', cancel, true);
    return () => {
      element.removeEventListener('touchstart', start, true);
      element.removeEventListener('touchmove', drag, true);
      element.removeEventListener('touchend', end, true);
      element.removeEventListener('touchcancel', cancel, true);
      resetMotion?.cancel();
      page.current?.style.removeProperty('transform');
    };
  }, [dialog, page, enabled]);
}
