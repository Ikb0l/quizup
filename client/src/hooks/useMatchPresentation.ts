import { useEffect, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../stores/authStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useGameStore } from '../stores/gameStore';
import { useProgressionStore } from '../stores/progressionStore';
import type { QuestionTiming } from '../lib/gameplay/questionTiming';
import { countdownClockStore, questionClockStore, type CountdownTiming } from '../lib/gameplay/matchClockStore';

export function useMatchIdentity() {
  const user = useAuthStore(state => state.user);
  const {
    players,
    isSpectator,
    matchCategory,
    roundIntro,
    queueParentCategory,
    queueSubcategories,
    matchMode,
    queueMode,
  } = useGameStore(useShallow(state => ({
    players: state.players,
    isSpectator: state.isSpectator,
    matchCategory: state.matchCategory,
    roundIntro: state.roundIntro,
    queueParentCategory: state.queueParentCategory,
    queueSubcategories: state.queueSubcategories,
    matchMode: state.matchMode,
    queueMode: state.queueMode,
  })));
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

/**
 * Authoritative clocks live in module-level stores. The store recomputes from
 * server time on every packet and on second boundaries, then notifies React
 * only when a rendered value changed: no 20 Hz polling render loop, and no
 * stale frame when a question or countdown packet replaces the previous one.
 */
export function useCountdownClock(): CountdownTiming {
  return useSyncExternalStore(
    countdownClockStore.subscribe,
    countdownClockStore.getSnapshot,
    countdownClockStore.getSnapshot
  );
}

export function useQuestionClock(): QuestionTiming {
  return useSyncExternalStore(
    questionClockStore.subscribe,
    questionClockStore.getSnapshot,
    questionClockStore.getSnapshot
  );
}
