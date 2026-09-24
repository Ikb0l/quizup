import { useEffect, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useGameStore } from '../stores/gameStore';
import { useProgressionStore } from '../stores/progressionStore';

export function useMatchIdentity() {
  const user = useAuthStore(state => state.user);
  const { players, isSpectator, matchCategory, roundIntro, queueParentCategory, queueSubcategories, matchMode, queueMode } = useGameStore();
  const categories = useCategoryStore(state => state.categories);
  const left = (isSpectator ? players[0] : players.find(player => player.userId === user?.userId)) || players[0];
  const right = players.find(player => player.userId !== left?.userId);
  const topicId = roundIntro?.category || matchCategory || queueSubcategories[0] || queueParentCategory;
  const topic = categories.find(category => category.id === topicId || category.databaseId === topicId);
  return { user, left, right, topic, isSpectator, practice: (matchMode || queueMode) === 'practice' };
}

/** Match presentation uses the same privacy-filtered identity as public profiles. */
export function useMatchPublicIdentity(userId?: string) {
  const projection = useProgressionStore(state => userId ? state.publicPlayers[userId + ':identity'] : undefined);
  const ownerId = useProgressionStore(state => state.ownerId);
  const revision = useProgressionStore(state => state.publicRevision);
  const fetch = useProgressionStore(state => state.publicPlayer);
  useEffect(() => {
    if (ownerId && userId && /^[0-9a-f-]{36}$/i.test(userId)) void fetch(userId);
  }, [userId, ownerId, revision, fetch]);
  return projection?.enabled && projection.visible && projection.userId === userId ? projection : undefined;
}

function useServerNow() {
  const offset = useGameStore(state => state.serverTimeOffsetMs || 0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 50);
    // Packet-driven renders must use a fresh clock, including a reconnect that
    // arrives between timer ticks or while the tab's timers are throttled.
    const unsubscribe = useGameStore.subscribe(update);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); unsubscribe(); document.removeEventListener('visibilitychange', update); };
  }, []);
  return now - offset;
}

export function useCountdownClock(countdown?: number) {
  const startedAt = useGameStore(state => state.countdownStartedAtMs);
  const endsAt = useGameStore(state => state.countdownEndsAtMs);
  const offset = useGameStore(state => state.serverTimeOffsetMs || 0);
  const [fallbackStart] = useState(Date.now);
  const now = useServerNow();
  const start = startedAt ?? fallbackStart - offset;
  const end = endsAt ?? start + Math.max(0, countdown || 0) * 1000;
  // Negative CSS delay starts reconnects at the existing choreography position.
  const elapsedAtEntry = Math.max(0, fallbackStart - offset - start);
  return { seconds: Math.ceil(Math.max(0, end - now) / 1000), elapsedAtEntry };
}

export function useQuestionClock() {
  const { questionStartServerMs, timeLimitMs, currentQuestion } = useGameStore();
  const now = useServerNow();
  const answerStart = currentQuestion?.answersOpenAtMs ?? questionStartServerMs;
  const deadline = currentQuestion?.answerDeadlineMs ?? (answerStart == null ? null : answerStart + timeLimitMs);
  const remaining = deadline == null ? timeLimitMs : Math.max(0, Math.min(timeLimitMs, deadline - now));
  const reading = currentQuestion?.answersOpenAtMs != null && now < currentQuestion.answersOpenAtMs;
  const answersReady = currentQuestion?.answersAvailable !== false && !reading && (currentQuestion?.question.options.length || 0) > 0;
  const readStart = currentQuestion?.questionShownAtMs;
  const readProgress = readStart != null && answerStart != null ? Math.max(0, Math.min(1, (now - readStart) / Math.max(1, answerStart - readStart))) : 1;
  const readSeconds = reading && answerStart != null ? Math.ceil(Math.max(0, answerStart - now) / 1000) : 0;
  // A reconnect or late release packet must not replay a fresh options entrance.
  const optionsEntering = answersReady && currentQuestion?.answersOpenAtMs != null && now - currentQuestion.answersOpenAtMs < 250;
  return { seconds: Math.ceil(remaining / 1000), progress: timeLimitMs > 0 ? remaining / timeLimitMs : 0, reading, answersReady, readProgress, readSeconds, optionsEntering };
}
