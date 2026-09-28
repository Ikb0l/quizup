import { useLayoutEffect, useRef } from 'react';

// CSS owns the minimum/maximum height. Measure only on text or available-width
// changes, so short drafts shrink again without animating the surrounding page.
function fit(input: HTMLTextAreaElement | null) {
  if (!input) return;
  input.style.overflowY = 'hidden';
  input.style.height = 'auto';
  const border = input.offsetHeight - input.clientHeight;
  input.style.height = `${input.scrollHeight + border}px`;
  input.style.overflowY = 'auto';
}

export function useAutosizeTextarea(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { fit(ref.current); }, [value]);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    let width = input.getBoundingClientRect().width;
    const resize = () => fit(input);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
      const next = input.getBoundingClientRect().width;
      if (next !== width) { width = next; resize(); }
    });
    observer?.observe(input);
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
    };
  }, []);
  return ref;
}
