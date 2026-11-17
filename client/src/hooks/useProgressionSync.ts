import { useEffect } from 'react';
import nakama from '../shared/lib/nakama';
import { useFriendsStore } from '../stores/friendsStore';
import { useProgressionStore } from '../stores/progressionStore';

function sameMembership(before: readonly { id: string }[], after: readonly { id: string }[]) {
  if (before === after) return true;
  const prior = new Set(before.map(player => player.id)), next = new Set(after.map(player => player.id));
  return prior.size === next.size && [...next].every(id => prior.has(id));
}

export function useProgressionSync(ownerId: string | null) {
  const resetAt = useProgressionStore(state => state.snapshot?.enabled ? state.snapshot.daily.resetsAt : null);
  useEffect(() => {
    if (!resetAt || !ownerId) return;
    const delay = Math.max(1000, Math.min(86401000, Date.parse(resetAt) - Date.now() + 1000));
    if (!Number.isFinite(delay)) return;
    const timer = setTimeout(() => { if (!document.hidden) void useProgressionStore.getState().refresh(); }, delay);
    return () => clearTimeout(timer);
  }, [ownerId, resetAt]);
  useEffect(() => {
    const store = useProgressionStore;
    store.getState().setOwner(ownerId);
    if (!ownerId) return;
    let active = true, timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (!active || document.hidden) return;
      void store.getState().refresh(true);
      store.getState().invalidatePublic();
    };
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ revision: number; sourceId?: string }>).detail;
      if (detail && detail.revision <= (store.getState().snapshot?.revision ?? -1)) return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null; refresh();
      }, 150);
    };
    const seasonChanged = () => {
      refresh();
      // Seasonal ownership can change independently of the current XP projection.
      const state = store.getState();
      if (state.loaded.rewards || state.collectionLoading.rewards) void state.loadCollection('rewards');
    };
    const unsubscribe = nakama.onConnectionStateChange(state => { if (state === 'connected') refresh(); });
    const unsubscribeFriends = useFriendsStore.subscribe((state, previous) => {
      // Presence, ordering and unchanged polling results do not alter profile access.
      if (!sameMembership(previous.friends, state.friends) || !sameMembership(previous.blockedUsers, state.blockedUsers)) store.getState().invalidatePublic();
    });
    window.addEventListener('progression:changed', changed);
    window.addEventListener('season:changed', seasonChanged);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      active = false; if (timer) clearTimeout(timer); unsubscribe(); unsubscribeFriends();
      window.removeEventListener('progression:changed', changed); window.removeEventListener('season:changed', seasonChanged); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh);
      store.getState().setOwner(null);
    };
  }, [ownerId]);
}
