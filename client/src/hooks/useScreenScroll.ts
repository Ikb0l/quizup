import { useLayoutEffect, useRef } from 'react';

// Keep a list's reading position on its own browser history entry.
export function useScreenScroll(key: string, ready = true) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!ready || !element) return;
    const path = window.location.hash.split('?')[0];
    const saved = window.history.state?.screenScroll?.[key];
    element.scrollTop = typeof saved === 'number' && Number.isFinite(saved) ? saved : 0;
    const remember = () => {
      if (window.location.hash.split('?')[0] !== path) return;
      window.history.replaceState({
        ...window.history.state,
        screenScroll: { ...window.history.state?.screenScroll, [key]: element.scrollTop },
      }, '');
    };
    element.addEventListener('scroll', remember, { passive: true });
    return () => element.removeEventListener('scroll', remember);
  }, [key, ready]);
  return ref;
}
