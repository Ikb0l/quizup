import { useEffect, useRef } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/portrait-ignition.css';

/** A single, pre-rendered flame burst. The transparent center sits behind the portrait. */
export function PortraitIgnition({ size = 'duel', active = true, className = '' }: {
  size?: 'duel' | 'profile'; active?: boolean; className?: string;
}) {
  const motion = useMotionEnabled();
  const ref = useRef<HTMLSpanElement>(null);
  const played = useRef(false);
  useEffect(() => {
    if (!active) { played.current = false; return; }
    if (!motion) { played.current = true; return; }
    const ring = ref.current;
    if (played.current || !ring || !ring.animate) return;
    let fire: Animation | undefined;
    let envelope: Animation | undefined;
    const observer = new IntersectionObserver(entries => {
      if (played.current || !entries.some(entry => entry.isIntersecting)) return;
      played.current = true;
      observer.disconnect();
      const duration = size === 'duel' ? 1080 : 1480;
      fire = ring.animate([{ backgroundPositionX: '0%' }, { backgroundPositionX: '100%' }],
        { duration, easing: 'steps(23, end)' });
      envelope = ring.animate([
        { opacity: 0, transform: 'scale(.86)' },
        { opacity: 1, transform: 'scale(1.03)', offset: .18 },
        { opacity: .9, transform: 'scale(1)', offset: .62 },
        { opacity: 0, transform: 'scale(.98)' },
      ], { duration, easing: 'ease-out' });
    });
    observer.observe(ring);
    return () => { observer.disconnect(); fire?.cancel(); envelope?.cancel(); };
  }, [active, motion, size]);
  return active && motion ? <span aria-hidden="true" ref={ref}
    className={'portrait-ignition portrait-ignition--' + size + ' ' + className} /> : null;
}
