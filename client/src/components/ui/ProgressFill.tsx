import { useEffect, useRef } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/vector-motion.css';

/** Grow the painted fill without laying out the surrounding page each frame. */
export function ProgressFill({ fraction, initialFraction }: { fraction: number; initialFraction?: number }) {
  const value = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const initial = initialFraction !== undefined && Number.isFinite(initialFraction) ? Math.max(0, Math.min(1, initialFraction)) : value;
  const ref = useRef<HTMLSpanElement>(null), previous = useRef(initial);
  const enabled = useMotionEnabled();
  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    const fill = ref.current;
    if (!enabled || !fill || value <= before || typeof fill.animate !== 'function') return;
    const grow = fill.animate([{ transform: `scaleX(${before / value})` }, { transform: 'scaleX(1)' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
    const flare = fill.querySelector('.progress-fill__tip')?.animate([
      { opacity: 0 }, { opacity: .92, offset: .24 }, { opacity: .85, offset: .58 }, { opacity: 0 },
    ], { duration: 730, easing: 'ease-out' });
    const glint = fill.querySelector('svg')?.animate([
      { transform: 'translateX(-100%)', opacity: 0 }, { opacity: .55, offset: .3 }, { transform: 'translateX(100%)', opacity: 0 },
    ], { duration: 680, delay: 80, easing: 'ease-out' });
    return () => { grow.cancel(); glint?.cancel(); flare?.cancel(); };
  }, [value, enabled]);
  return <span ref={ref} className="progress-fill" style={{ width: value * 100 + '%', transformOrigin: 'left center', transition: 'none', overflow: 'hidden' }}>
    <span className="progress-fill__tip" aria-hidden="true" />
    <svg className="progression-meter__glint" viewBox="0 0 100 10" preserveAspectRatio="none" fill="none" aria-hidden="true"><path d="m35 10 9-10m-1 10 9-10m-1 10 9-10" stroke="currentColor" strokeWidth="3" /></svg>
  </span>;
}
