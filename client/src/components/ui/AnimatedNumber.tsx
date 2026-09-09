import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** Only the visual number interpolates; assistive technology receives the real total. */
export function AnimatedNumber({ value, duration = 800 }: { value: number; duration?: number }) {
  const { i18n } = useTranslation();
  const enabled = useMotionEnabled();
  const [display, setDisplay] = useState(() => enabled ? 0 : value);
  const previous = useRef(display);
  useEffect(() => {
    if (!enabled) { previous.current = value; return; }
    const start = previous.current;
    let frame = 0;
    const began = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - began) / Math.max(1, duration));
      const next = Math.round(start + (value - start) * (1 - (1 - progress) ** 3));
      previous.current = next;
      setDisplay(next);
      if (progress < 1 && start !== value) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration, enabled]);
  return <span className="animated-number">
    <span className="sr-only">{value.toLocaleString(i18n.language)}</span>
    <span aria-hidden="true">{(enabled ? display : value).toLocaleString(i18n.language)}</span>
  </span>;
}
