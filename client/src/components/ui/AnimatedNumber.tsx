import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** Only the visual number interpolates; assistive technology receives the real total. */
export const AnimatedNumber = memo(function AnimatedNumber({ value, duration = 800 }: { value: number; duration?: number }) {
  const { i18n } = useTranslation();
  const enabled = useMotionEnabled();
  const visual = useRef<HTMLSpanElement>(null);
  const previous = useRef(enabled ? 0 : value);
  const formatter = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  useLayoutEffect(() => {
    const node = visual.current;
    if (!node) return;
    const write = (next: number) => {
      previous.current = next;
      node.textContent = formatter.format(next);
    };
    if (!enabled) { write(value); return; }
    const start = previous.current;
    // React owns the real accessible total; only this text node changes per
    // frame, reusing the formatter without React reconciliation for every tick.
    write(start);
    if (start === value) return;
    let frame = 0;
    const began = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - began) / Math.max(1, duration));
      const next = Math.round(start + (value - start) * (1 - (1 - progress) ** 3));
      if (next !== previous.current) write(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration, enabled, formatter]);
  return <span className="animated-number">
    <span className="sr-only">{formatter.format(value)}</span>
    <span ref={visual} aria-hidden="true" />
  </span>;
});
