import type { PointerEvent, RefObject } from 'react';
import { useRef } from 'react';
import { animateElement, easeOut, reducedMotion } from '../ui/motion';

export type WorkoutDirection = 1 | -1;
type Point = { x: number; y: number };
type Gesture = { pointer: number; direction: WorkoutDirection; start: Point; active: boolean; offset: number };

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

export function useWorkoutSwipe(page: RefObject<HTMLElement | null>, enabled: boolean, canMove: (direction: WorkoutDirection) => boolean,
  move: (direction: WorkoutDirection, offset: number) => void) {
  const gesture = useRef<Gesture | null>(null);
  const resetMotion = useRef<Animation | undefined>(undefined);

  function undoPreview() {
    const element = page.current;
    if (!element?.style.transform) return;
    const from = element.style.transform;
    element.style.removeProperty('transform');
    resetMotion.current?.cancel();
    resetMotion.current = animateElement(element, [{ transform: from }, { transform: 'none' }], { duration: 180, easing: easeOut });
  }

  function down(event: PointerEvent<HTMLDialogElement>) {
    if (!enabled || event.pointerType !== 'touch' || !event.isPrimary || gesture.current
      || (event.target instanceof Element && event.target.closest('button, a, input, select, textarea, [role="slider"]'))) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const direction = workoutEdge(event.clientX - bounds.left, bounds.width);
    if (!direction) return;
    resetMotion.current?.cancel();
    gesture.current = { pointer: event.pointerId, direction, start: { x: event.clientX, y: event.clientY }, active: false, offset: 0 };
  }

  function drag(event: PointerEvent<HTMLDialogElement>) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (!current.active) {
      const next = workoutDrag(current.start, { x: event.clientX, y: event.clientY }, current.direction);
      if (next === 'cancel') { gesture.current = null; return; }
      if (next === 'wait') return;
      current.active = true;
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Some browsers have already claimed this touch. */ }
    }
    const delta = Math.max(0, (event.clientX - current.start.x) * current.direction);
    const travel = canMove(current.direction) ? Math.min(delta * .63, 130) : Math.min(delta * .14, 16);
    current.offset = current.direction * travel;
    if (page.current && !reducedMotion()) page.current.style.transform = 'translate3d(' + current.offset + 'px,0,0)';
  }

  function finish(event: PointerEvent<HTMLDialogElement>, cancelled = false) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    gesture.current = null;
    if (!cancelled && current.active && commitsWorkoutSwipe(current.start, { x: event.clientX, y: event.clientY },
      current.direction, event.currentTarget.clientWidth)) {
      page.current?.style.removeProperty('transform');
      move(current.direction, reducedMotion() ? 0 : current.offset);
    } else {
      undoPreview();
    }
  }

  return {
    onPointerDownCapture: down, onPointerMoveCapture: drag, onPointerUpCapture: finish,
    onPointerCancelCapture: (event: PointerEvent<HTMLDialogElement>) => finish(event, true),
    onLostPointerCapture: (event: PointerEvent<HTMLDialogElement>) => {
      // Taking explicit capture from a touched child first releases that child's implicit capture.
      if (event.target === event.currentTarget) finish(event, true);
    },
  };
}
