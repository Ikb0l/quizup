import { useMotionEnabled } from './useMotionEnabled';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../stores/authStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useMatchState, useSessionClocks } from './useMatchSession';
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
  } = useMatchState(useShallow(state => ({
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
  const saved = useMatchState(state => state.savedChallenge);
  const left = (isSpectator ? players[0] : players.find(player => player.userId === (saved?.userId || user?.userId))) || players[0];
  const right = players.find(player => player.userId !== left?.userId);
  const topicId = roundIntro?.category || matchCategory || queueSubcategories[0] || queueParentCategory;
  const topic = categories.find(category => category.id === topicId || category.databaseId === topicId)
    || (saved && topicId ? { id: topicId, name: saved.topicName, icon: '' } : undefined);
  return { user, left, right, topic, isSpectator, saved, practice: (matchMode || queueMode) === 'practice' };
}

/** Match presentation uses the same privacy-filtered identity as public profiles. */
export function useMatchPublicIdentityState(userId?: string) {
  const projection = useProgressionStore(state => userId ? state.publicPlayers[userId + ':identity'] : undefined);
  const error = useProgressionStore(state => userId ? !!state.publicErrors[userId + ':identity'] : false);
  const ownerId = useProgressionStore(state => state.ownerId);
  const revision = useProgressionStore(state => state.publicRevision);
  const fetch = useProgressionStore(state => state.publicPlayer);
  useEffect(() => {
    if (!ownerId || !userId || !/^[0-9a-f-]{36}$/i.test(userId)) return;
    const state = useProgressionStore.getState(), key = userId + ':identity';
    // Round screens remount frequently. Reuse this visibility revision's result,
    // including failures; invalidation clears it and permits a fresh read.
    if (!state.publicPlayers[key] && !state.publicErrors[key]) void fetch(userId);
  }, [userId, ownerId, revision, fetch]);
  return {
    identity: projection?.enabled && projection.visible && projection.userId === userId ? projection : undefined,
    settled: !userId || !!projection || error,
  };
}

export function useMatchPublicIdentity(userId?: string) {
  return useMatchPublicIdentityState(userId).identity;
}

/**
 * Authoritative clocks live in module-level stores. The store recomputes from
 * server time on every packet and on second boundaries, then notifies React
 * only when a rendered value changed: no 20 Hz polling render loop, and no
 * stale frame when a question or countdown packet replaces the previous one.
 */
export function useCountdownClock(): CountdownTiming {
  const clock = useSessionClocks()?.countdown || countdownClockStore;
  return useSyncExternalStore(
    clock.subscribe,
    clock.getSnapshot,
    clock.getSnapshot
  );
}

const noClockSubscription = () => () => {};

export function useQuestionClock(active = true): QuestionTiming {
  const clock = useSessionClocks()?.question || questionClockStore;
  return useSyncExternalStore(
    active ? clock.subscribe : noClockSubscription,
    clock.getSnapshot,
    clock.getSnapshot
  );
}

/** A one-shot entrance belongs to this mount. A hidden tab or a preference
 * change consumes it so resuming shows the settled composition immediately. */
export function useMatchEntranceMotion() {
  const enabled = useMotionEnabled();
  const [interrupted, setInterrupted] = useState(!enabled);
  if (!enabled && !interrupted) setInterrupted(true);
  return enabled && !interrupted;
}
