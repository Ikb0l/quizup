import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { useSessionClocks } from '../../hooks/useMatchSession';
import { getServerNow } from '../../lib/gameplay/serverClock';
import { TIMER_CIRCUMFERENCE } from '../../lib/gameplay/questionTiming';

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/**
 * Circular question timer. React owns the number and the state classes; this
 * component owns the smooth dial through direct DOM writes so a 1 Hz commit
 * can never overwrite the animation and the tick no longer re-renders the tree.
 */
export const TimerDial = memo(function TimerDial({
  seconds,
  deadlineMs,
  timeLimitMs,
  urgent,
  warning,
  waiting,
  ariaLabel,
}: {
  seconds: number;
  deadlineMs: number | null;
  timeLimitMs: number;
  urgent: boolean;
  warning: boolean;
  waiting: boolean;
  ariaLabel: string;
}) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const valueRef = useRef<SVGCircleElement>(null);
  const previous = useRef({ deadlineMs, seconds, urgent, consumed: urgent });
  const motionEnabled = useMotionEnabled();
  const now = useSessionClocks()?.now || getServerNow;

  useLayoutEffect(() => {
    const dial = rootRef.current;
    if (!dial) return;
    const last = previous.current;
    const sameRound = last.deadlineMs === deadlineMs;
    const crossing = sameRound && !last.urgent && urgent && last.seconds - seconds === 1;
    if (!sameRound || !urgent || !motionEnabled) delete dial.dataset.pulse;
    if (crossing && motionEnabled && !last.consumed && seconds > 0) dial.dataset.pulse = 'true';
    previous.current = { deadlineMs, seconds, urgent, consumed: urgent || (sameRound && last.consumed) };
  }, [deadlineMs, seconds, urgent, motionEnabled]);

  const write = useCallback(() => {
    const remaining = deadlineMs == null
      ? timeLimitMs
      : Math.max(0, Math.min(timeLimitMs, deadlineMs - now()));
    const progress = timeLimitMs > 0 ? remaining / timeLimitMs : 1;
    rootRef.current?.style.setProperty('--timer-turn', `${-360 * (1 - progress)}deg`);
    valueRef.current?.setAttribute('stroke-dashoffset', String(TIMER_CIRCUMFERENCE * (1 - progress)));
  }, [deadlineMs, timeLimitMs, now]);

  // Keep the dial exact before first paint and on every second-level commit
  // (the latter also covers reduced motion, where no frame loop runs).
  useLayoutEffect(() => {
    write();
  }, [write, seconds]);

  useEffect(() => {
    if (!motionEnabled || deadlineMs == null) return;
    let frame = 0;
    const loop = () => {
      write();
      if (deadlineMs - now() > 1) frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [deadlineMs, motionEnabled, write, now]);

  return (
    <span
      ref={rootRef}
      className={'duel-timer' + (urgent ? ' duel-timer--urgent' : '') + (warning ? ' duel-timer--warning' : '') + (waiting ? ' duel-timer--waiting' : '')}
      role="timer"
      data-expired={seconds === 0 || undefined}
      aria-label={ariaLabel}
    >
      <svg viewBox="0 0 66 66" fill="none" aria-hidden="true">
        <circle className="duel-timer__track" cx="33" cy="33" r="29" strokeWidth="2" />
        <circle
          ref={valueRef}
          className="duel-timer__value"
          cx="33"
          cy="33"
          r="29"
          strokeWidth="3"
          strokeDasharray={TIMER_CIRCUMFERENCE}
        />
      </svg>
      <span className="duel-timer__tip" aria-hidden="true">
        <i />
      </span>
      {urgent && seconds > 0 && <span className="duel-timer__pulse" aria-hidden="true" />}
      <strong>{seconds}</strong>
    </span>
  );
});

/**
 * Reading countdown ring. Same contract as TimerDial: React updates the
 * numeral once per second, the ring is written directly per frame.
 */
export const ReadingDial = memo(function ReadingDial({
  readStartMs,
  answerStartMs,
}: {
  readStartMs: number | null;
  answerStartMs: number | null;
}) {
  const ringRef = useRef<SVGCircleElement>(null);
  const motionEnabled = useMotionEnabled();
  const now = useSessionClocks()?.now || getServerNow;

  const write = useCallback(() => {
    const span = readStartMs != null && answerStartMs != null ? Math.max(1, answerStartMs - readStartMs) : null;
    const progress = span == null || readStartMs == null ? 1 : clamp01((now() - readStartMs) / span);
    ringRef.current?.setAttribute('stroke-dashoffset', String(1 - progress));
  }, [answerStartMs, readStartMs, now]);

  useLayoutEffect(() => {
    write();
  }, [write]);

  useEffect(() => {
    if (!motionEnabled || readStartMs == null || answerStartMs == null) return;
    let frame = 0;
    const loop = () => {
      write();
      if (now() < answerStartMs) frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [answerStartMs, motionEnabled, readStartMs, write, now]);

  return (
    <circle
      ref={ringRef}
      className="match-reading-space__progress"
      cx="32"
      cy="32"
      r="28"
      stroke="currentColor"
      strokeWidth="3"
      pathLength="1"
      strokeDasharray="1"
    />
  );
});
