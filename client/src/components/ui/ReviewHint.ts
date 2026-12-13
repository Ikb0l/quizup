import { useEffect, useRef } from 'react';
import type { MatchReviewItem } from '../../shared/lib/nakama';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** Wait for the first useful explanation to enter view. Keep the receipt in
 * the dialog, since changing the filter can remount all the question rows. */
export function useReviewHint(questions: MatchReviewItem[], matchId?: string | null) {
  const motion = useMotionEnabled();
  const mark = useRef<HTMLSpanElement>(null);
  const shown = useRef(false);
  const first = questions.find(row => !row.myCorrect && row.explanation?.trim())?.questionNumber;
  useEffect(() => { shown.current = false; }, [matchId]);
  useEffect(() => {
    const node = mark.current;
    if (!node || shown.current) return;
    const details = node.closest('details');
    if (!details || details.open || !motion || !node.animate || typeof IntersectionObserver === 'undefined') {
      shown.current = true;
      return;
    }
    let hint: Animation | undefined;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      shown.current = true;
      if (details.open || document.hidden || details.closest('[inert]')) return;
      hint = node.animate([
        { transform: 'scaleX(0)', opacity: 0 },
        { transform: 'scaleX(1)', opacity: 1, offset: .32 },
        { transform: 'scaleX(1)', opacity: 1, offset: .7 },
        { transform: 'scaleX(1)', opacity: 0 },
      ], { duration: 1450, easing: 'ease-out' });
    }, { threshold: .9 });
    observer.observe(node);
    const stop = () => { shown.current = true; observer.disconnect(); hint?.cancel(); };
    details.addEventListener('toggle', stop);
    return () => { observer.disconnect(); hint?.cancel(); details.removeEventListener('toggle', stop); };
  }, [first, motion, matchId]);
  return (row: MatchReviewItem) => row.questionNumber === first ? mark : undefined;
}
