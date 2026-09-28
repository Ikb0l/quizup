import { useEffect, useRef } from 'react';
import { useMotionEnabled } from './useMotionEnabled';

/** A real selection or new unread count gets one gesture; ordinary renders do not. */
export function useIconMotion(value: string | number, kind: 'navigation' | 'notification') {
  const ref = useRef<HTMLDivElement | null>(null);
  const previous = useRef(value);
  const enabled = useMotionEnabled();
  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (!enabled || before === value || (kind === 'notification' && Number(value) <= Number(before))) return;
    const icon = ref.current?.querySelector<SVGSVGElement>(kind === 'navigation' ? '[aria-current="page"] > svg' : 'svg');
    if (!icon || typeof icon.animate !== 'function') return;
    const pieces = kind === 'navigation' && icon.querySelectorAll('rect').length === 9 ? [...icon.querySelectorAll('rect')] : [icon];
    const animations = pieces.map((piece, index) => piece.animate(kind === 'notification' ? [
      { transform: 'rotate(0deg)' }, { transform: 'rotate(-12deg)', offset: .2 }, { transform: 'rotate(9deg)', offset: .45 }, { transform: 'rotate(-4deg)', offset: .7 }, { transform: 'rotate(0deg)' },
    ] : pieces.length > 1 ? [{ opacity: .4, transform: 'translateY(2px)' }, { opacity: 1, transform: 'translateY(0)' }] : [
      { transform: 'translateY(0) scale(.9)' }, { transform: 'translateY(-3px) scale(1.05)', offset: .5 }, { transform: 'translateY(-2px) scale(1)' },
    ], { duration: kind === 'notification' ? 520 : 320, delay: pieces.length > 1 ? index * 18 : 0, easing: 'cubic-bezier(.2,.8,.2,1)' }));
    return () => animations.forEach(animation => animation.cancel());
  }, [value, kind, enabled]);
  return ref;
}
