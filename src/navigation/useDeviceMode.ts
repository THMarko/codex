import { useSyncExternalStore } from 'react';

const compactQuery = '(max-width: 700px), (pointer: coarse) and (max-width: 1000px), (pointer: coarse) and (max-height: 500px) and (max-width: 1140px)';

function subscribe(update: () => void) {
  const media = window.matchMedia(compactQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

export function useCompactLayout() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(compactQuery).matches);
}
