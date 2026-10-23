import { useLayoutEffect, useRef } from 'react';
import { trackScreenScroll } from '../lib/screen-scroll';

// Keep a list's reading position on its own browser history entry.
export function useScreenScroll(key: string, ready = true) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!ready || !element) return;
    return trackScreenScroll(element, key);
  }, [key, ready]);
  return ref;
}
