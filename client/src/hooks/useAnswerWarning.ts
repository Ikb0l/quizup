import { useEffect, useRef } from 'react';
import { useMatchState } from './useMatchSession';
import { gameSounds } from '../lib/audio/useSoundEffects';

/** One quiet warning when a visible, unanswered round crosses its threshold. */
export function useAnswerWarning(seconds: number, ready: boolean, enabled: boolean) {
  const question = useMatchState(state => state.currentQuestion);
  const limit = useMatchState(state => state.timeLimitMs);
  const previous = useRef<{ id: string; seconds: number; ready: boolean }>();
  const warned = useRef('');
  const id = `${useMatchState(state => state.matchId)}:${question?.questionNumber}:${question?.question.id}`;
  const threshold = Math.min(3, Math.max(1, Math.floor(limit / 5000)));
  useEffect(() => {
    const reset = () => { previous.current = undefined; };
    document.addEventListener('visibilitychange', reset);
    return () => document.removeEventListener('visibilitychange', reset);
  }, []);
  useEffect(() => {
    const last = previous.current;
    previous.current = { id, seconds, ready };
    if (last?.id !== id || !last.ready || !ready || warned.current === id) return;
    if (last.seconds > threshold && seconds <= threshold) {
      warned.current = id;
      // A resumed/throttled tab must never play an overdue warning.
      if (enabled && !document.hidden && seconds > 0 && last.seconds - seconds <= 1) gameSounds.onTimeWarning();
    }
  }, [id, seconds, ready, enabled, threshold]);
}
