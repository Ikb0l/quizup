import { useLayoutEffect, useRef } from 'react';
import { fitQuestionTypography } from '../lib/gameplay/fitQuestionTypography';

/** Measure content, fonts and available space; timer ticks do not trigger work. */
export function useQuestionTypography(contentKey: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let active = true;
    const measure = () => { if (active) fitQuestionTypography(root); };
    measure();
    const observer = new ResizeObserver(measure);
    // The question section uses display:contents in landscape.
    if (root.matches('.duel-answers')) observer.observe(root);
    else {
      const copy = root.querySelector('.duel-question-copy');
      if (copy) observer.observe(copy);
    }
    void document.fonts.ready.then(measure);
    document.fonts.addEventListener('loadingdone', measure);
    window.addEventListener('resize', measure);
    return () => {
      active = false;
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
      window.removeEventListener('resize', measure);
    };
  }, [contentKey]);
  return ref;
}
