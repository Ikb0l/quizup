import { useEffect, useRef } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/vector-motion.css';

type Kind = 'heart' | 'bookmark' | 'helpful' | 'celebrate' | 'check' | 'loading' | 'trophy' | 'connect';
const shapes: Record<Kind, string> = {
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z',
  bookmark: 'M6 3h12v18l-6-4-6 4V3Z',
  helpful: 'M9 18h6m-5 3h4M8 14a7 7 0 1 1 8 0l-1 4H9l-1-4Z',
  celebrate: 'm12 2 3 6.5 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-1L12 2Z',
  check: 'm5 12 4.5 4.5L19 7',
  loading: 'M12 6C9 3 5 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2Zm0 0v15',
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0V3Zm0 2H3v3a4 4 0 0 0 4 4m10-7h4v3a4 4 0 0 1-4 4m-5 2v5m-4 2h8m-7-2h6',
  connect: 'M8 8a3 3 0 1 0 0 .01M5 18c0-5 6-5 6 0m5-10a3 3 0 1 0 0 .01M13 18c0-5 6-5 6 0',
};

/** Tiny vectors carry feedback, never content, permission or loading decisions. */
export function VectorMotion({ kind, size = 24, active = true, animateOnMount = true }: { kind: Kind; size?: number; active?: boolean; animateOnMount?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const previous = useRef<boolean | undefined>(undefined);
  const motion = useMotionEnabled();
  useEffect(() => {
    const changed = previous.current === undefined ? animateOnMount : previous.current !== active;
    previous.current = active;
    const svg = ref.current;
    if (!svg || !motion || !active || typeof svg.animate !== 'function') return;
    const looping = kind === 'loading' || kind === 'connect';
    if (!changed && !looping) return;
    let animations: Animation[] = [];
    const stop = () => { animations.forEach(animation => animation.cancel()); animations = []; };
    const start = () => {
      stop();
      const body = svg.querySelector('.vector-motion__body')!, accent = svg.querySelector('.vector-motion__accent')!;
      const options = { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' };
      if (kind === 'loading') animations.push(accent.animate([
        { transform: 'scaleX(1)', opacity: .35 }, { transform: 'scaleX(.05)', opacity: .8, offset: .48 }, { transform: 'scaleX(1)', opacity: .35 },
      ], { duration: 1600, iterations: Infinity, easing: 'ease-in-out' }));
      else if (kind === 'connect') animations.push(accent.animate([{ opacity: .2, transform: 'scaleX(.5)' }, { opacity: 1, transform: 'scaleX(1)' }, { opacity: .2, transform: 'scaleX(.5)' }], { duration: 1600, iterations: Infinity, easing: 'ease-in-out' }));
      else {
        animations.push(body.animate(kind === 'bookmark' ? [{ transform: 'translateY(-3px)' }, { transform: 'translateY(1px)', offset: .65 }, { transform: 'translateY(0)' }] : [{ transform: 'scale(.82)' }, { transform: 'scale(1.14)', offset: .45 }, { transform: 'scale(1)' }], options));
        if (kind === 'check') animations.push(body.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { ...options, duration: 300 }));
        else animations.push(accent.animate([{ opacity: 0, transform: 'scale(.65)' }, { opacity: .7, transform: 'scale(1)', offset: .35 }, { opacity: 0, transform: 'scale(1.2)' }], { ...options, duration: 500 }));
      }
    };
    if (!looping) { start(); return stop; }
    // Only genuine waiting states loop, and only while visible on screen.
    const observer = new IntersectionObserver(entries => entries[0]?.isIntersecting ? start() : stop());
    observer.observe(svg);
    return () => { observer.disconnect(); stop(); };
  }, [active, animateOnMount, kind, motion]);
  return <svg ref={ref} className={'vector-motion vector-motion--' + kind} data-active={active} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path className="vector-motion__body" d={shapes[kind]} pathLength={kind === 'check' ? 1 : undefined} />
    {kind === 'loading' ? <path className="vector-motion__accent" d="M12 6c3-3 7-3 10-2v15c-3-1-7-1-10 2Z" fill="currentColor" stroke="none" />
      : kind === 'connect' ? <path className="vector-motion__accent" d="M9 12h6m-2-2 2 2-2 2" />
      : <g className="vector-motion__accent"><path d="M12 0v2M23 7l-2 1M1 7l2 1M3 21l2-2m16 2-2-2" /></g>}
  </svg>;
}
