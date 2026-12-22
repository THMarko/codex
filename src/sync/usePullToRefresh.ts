import { useEffect } from 'react';
import { userRefreshRequested } from './storage';

export function usePullToRefresh(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !matchMedia('(pointer: coarse)').matches) return;
    let start: { id: number; x: number; y: number } | null = null;
    function touchStart(event: TouchEvent) {
      start = null;
      if (window.scrollY > 0 || event.touches.length !== 1 || !(event.target instanceof Element)
        || event.target.closest('dialog, .app-nav, button, input, textarea, select')) return;
      const touch = event.touches[0];
      start = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    }
    function touchEnd(event: TouchEvent) {
      const point = start;
      start = null;
      if (!point || window.scrollY > 0) return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === point.id);
      if (!touch) return;
      const deltaY = touch.clientY - point.y;
      if (deltaY > 100 && deltaY > 2 * Math.abs(touch.clientX - point.x)) {
        window.dispatchEvent(new Event(userRefreshRequested));
      }
    }
    function cancel() { start = null; }
    window.addEventListener('touchstart', touchStart, { passive: true });
    window.addEventListener('touchend', touchEnd, { passive: true });
    window.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      window.removeEventListener('touchstart', touchStart);
      window.removeEventListener('touchend', touchEnd);
      window.removeEventListener('touchcancel', cancel);
    };
  }, [enabled]);
}
