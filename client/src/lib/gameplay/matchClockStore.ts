import { useGameStore } from '../../stores/gameStore';
import { getServerNow } from './serverClock';
import {
  nextQuestionTimingBoundaryMs,
  questionTimingsEqual,
  resolveQuestionTiming,
  type QuestionTiming,
} from './questionTiming';

export type CountdownTiming = {
  seconds: number;
  elapsedAtEntry: number;
  endMs: number | null;
};

type BoundaryStore<T> = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => T;
};

/**
 * External clock store: recomputes from authoritative server time whenever a
 * packet arrives and only notifies React when a rendered value changed. One
 * boundary timeout per second replaces the old 20 Hz polling render loop.
 */
function createBoundaryStore<T>(
  initial: T,
  compute: () => T,
  equal: (a: T, b: T) => boolean,
  nextBoundary: (snapshot: T, nowMs: number) => number | null
): BoundaryStore<T> {
  let snapshot = initial;
  let timeoutId: number | undefined;
  const listeners = new Set<() => void>();

  const publish = () => {
    const next = compute();
    if (equal(snapshot, next)) return;
    snapshot = next;
    listeners.forEach(listener => listener());
  };

  const schedule = () => {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    const now = getServerNow();
    const at = nextBoundary(snapshot, now);
    if (at == null) return;
    timeoutId = window.setTimeout(() => {
      timeoutId = undefined;
      publish();
      schedule();
    }, Math.max(0, at - now));
  };

  const refresh = () => {
    publish();
    schedule();
  };

  if (typeof window !== 'undefined') {
    snapshot = compute();
    useGameStore.subscribe(refresh);
    document.addEventListener('visibilitychange', refresh);
    schedule();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
  };
}

const EMPTY_QUESTION_TIMING: QuestionTiming = resolveQuestionTiming(null, null, 15000, 0);

export const questionClockStore = createBoundaryStore<QuestionTiming>(
  EMPTY_QUESTION_TIMING,
  () => {
    const state = useGameStore.getState();
    return resolveQuestionTiming(state.currentQuestion, state.questionStartServerMs, state.timeLimitMs, getServerNow());
  },
  questionTimingsEqual,
  nextQuestionTimingBoundaryMs
);

let countdownEntryServerMs: number | null = null;
let countdownStartedAt: number | null | undefined;

const countdownEqual = (a: CountdownTiming, b: CountdownTiming) =>
  a.seconds === b.seconds && a.elapsedAtEntry === b.elapsedAtEntry && a.endMs === b.endMs;

const nextCountdownBoundary = (snapshot: CountdownTiming, nowMs: number): number | null => {
  if (snapshot.endMs == null || nowMs >= snapshot.endMs) return null;
  const remaining = snapshot.endMs - nowMs;
  return snapshot.endMs - (Math.ceil(remaining / 1000) - 1) * 1000;
};

export const countdownClockStore = createBoundaryStore<CountdownTiming>(
  { seconds: 0, elapsedAtEntry: 0, endMs: null },
  () => {
    const state = useGameStore.getState();
    const startedAt = state.countdownStartedAtMs;
    const endsAt = state.countdownEndsAtMs;
    const active = state.phase === 'countdown' || startedAt != null || endsAt != null;
    if (!active) {
      countdownEntryServerMs = null;
      countdownStartedAt = startedAt;
      return { seconds: Math.max(0, state.countdown || 0), elapsedAtEntry: 0, endMs: null };
    }
    if (countdownStartedAt !== startedAt) {
      countdownStartedAt = startedAt;
      countdownEntryServerMs = Date.now() - (state.serverTimeOffsetMs ?? 0);
    }
    if (countdownEntryServerMs == null) {
      countdownEntryServerMs = Date.now() - (state.serverTimeOffsetMs ?? 0);
    }
    const entry = countdownEntryServerMs;
    const start = startedAt ?? entry;
    const end = endsAt ?? start + Math.max(0, state.countdown || 0) * 1000;
    return {
      seconds: Math.max(0, Math.ceil((end - getServerNow()) / 1000)),
      elapsedAtEntry: Math.max(0, entry - start),
      endMs: end,
    };
  },
  countdownEqual,
  nextCountdownBoundary
);
