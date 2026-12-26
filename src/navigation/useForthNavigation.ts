import { useLayoutEffect, useRef, useState } from 'react';
import { destinationFor, destinationHref, isRouteDate, type Destination } from './routes';

type Entry = { id: string; owner: string; href: string; scroll?: number; internalBack: boolean };
type Location = { destination: Destination; entry: Entry };

function currentLocation(owner: string): Location {
  const destination = destinationFor(location.pathname, location.search);
  const href = destinationHref(destination);
  const stored = history.state?.forth as Partial<Entry> | undefined;
  const entry: Entry = stored?.owner === owner && stored.href === href && typeof stored.id === 'string'
    ? {
      id: stored.id, owner, href, internalBack: stored.internalBack === true,
      ...(typeof stored.scroll === 'number' && Number.isFinite(stored.scroll) ? { scroll: Math.max(0, stored.scroll) } : {}),
    }
    : { id: crypto.randomUUID(), owner, href, internalBack: false };
  return { destination, entry };
}

export function useForthNavigation(owner: string) {
  const [current, setCurrent] = useState(() => currentLocation(owner));
  const live = useRef(current);
  const scrollPositions = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const former = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const initial = live.current;
    const fragment = initial.destination.view === 'Together' ? location.hash : '';
    history.replaceState({ forth: initial.entry }, '', initial.entry.href + fragment);

    function recordScroll() {
      scrollPositions.current.set(live.current.entry.id, window.scrollY);
    }

    function recordBeforeLeaving() {
      recordScroll();
      history.replaceState({ forth: { ...live.current.entry, scroll: window.scrollY } }, '', location.href);
    }

    function onBack() {
      const next = currentLocation(owner);
      live.current = next;
      setCurrent(next);
    }

    window.addEventListener('scroll', recordScroll, { passive: true });
    window.addEventListener('pagehide', recordBeforeLeaving);
    window.addEventListener('popstate', onBack);
    return () => {
      history.scrollRestoration = former;
      window.removeEventListener('scroll', recordScroll);
      window.removeEventListener('pagehide', recordBeforeLeaving);
      window.removeEventListener('popstate', onBack);
    };
  }, [owner]);

  useLayoutEffect(() => {
    const { entry, destination } = live.current;
    document.title = destination.view + ' · FORTH';
    const stored = scrollPositions.current.get(entry.id) ?? entry.scroll;
    if (stored !== undefined) {
      window.scrollTo({ top: stored, behavior: 'instant' });
      return;
    }
    const target = destination.section && document.getElementById(destination.section);
    if (target) {
      target.scrollIntoView({ block: 'start', behavior: 'instant' });
      target.focus({ preventScroll: true });
    } else window.scrollTo({ top: 0, behavior: 'instant' });
  }, [current.entry.id]);

  function navigate(destination: Destination, replace = false) {
    const href = destinationHref(destination);
    const previous = live.current;
    if (href === previous.entry.href) return;
    const previousEntry = { ...previous.entry, scroll: window.scrollY };
    scrollPositions.current.set(previousEntry.id, window.scrollY);
    const entry = { id: crypto.randomUUID(), owner, href, internalBack: !replace || previousEntry.internalBack };
    if (replace) history.replaceState({ forth: entry }, '', href);
    else {
      history.replaceState({ forth: previousEntry }, '', location.href);
      history.pushState({ forth: entry }, '', href);
    }
    const next = { destination, entry };
    live.current = next;
    setCurrent(next);
  }

  function selectDate(day: string) {
    const previous = live.current;
    const { view } = previous.destination;
    if (!isRouteDate(day) || (view !== 'Calendar' && view !== 'Progress')) return;
    const destination = { ...previous.destination, day };
    const href = destinationHref(destination);
    if (previous.entry.href === href) return;
    const entry = { ...previous.entry, href };
    history.replaceState({ forth: entry }, '', href);
    live.current = { destination, entry };
    setCurrent(live.current);
  }

  function back() {
    if (live.current.entry.internalBack) history.back();
    else navigate({ view: 'Today' }, true);
  }

  return { destination: current.destination, navigate, selectDate, back };
}
