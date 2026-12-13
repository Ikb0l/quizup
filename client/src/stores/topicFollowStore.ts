import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import { useAuthStore } from './authStore';

type FollowChange = { topicId: string; following: boolean };
interface TopicFollowState {
  userId: string | null;
  topicIds: string[];
  newFollow: string | null;
  loading: boolean;
  loaded: boolean;
  lastRead: number;
  pending: string[];
  error: boolean;
  failedChanges: FollowChange[];
  fetch: (force?: boolean) => Promise<void>;
  setFollowing: (topicId: string, following: boolean) => Promise<void>;
  retry: (topicId?: string) => Promise<void>;
}

const empty = {
  userId: null, topicIds: [], newFollow: null, loading: false, loaded: false, lastRead: 0,
  pending: [], error: false, failedChanges: [],
};
const staleAfter = 30_000;
let session = 0;
export const useTopicFollowStore = create<TopicFollowState>((set, get) => ({
  ...empty,
  fetch: async (force = false) => {
    const userId = useAuthStore.getState().user?.userId;
    if (!userId) return;
    if (get().userId !== userId) set({ ...empty, userId });
    const state = get();
    if (state.pending.length || state.loading || (state.loaded && !force && Date.now() - state.lastRead < staleAfter)) return;
    const owner = session;
    set({ loading: true, error: false });
    try {
      const data = await nakama.rpc<{ topicIds: string[] }>('get_topic_follows', {});
      if (owner !== session) return;
      if (!Array.isArray(data.topicIds)) throw new Error('Missing topic follows');
      const ids = new Set(data.topicIds);
      // Preserve identity on unchanged reads to avoid invalidating the feed.
      const same = ids.size === state.topicIds.length && state.topicIds.every(id => ids.has(id));
      set({
        topicIds: same ? state.topicIds : [...ids], loaded: true, lastRead: Date.now(),
        // A response can be lost after a successful write. A later read can
        // confirm the requested state, but must not erase an unmet intent.
        failedChanges: state.failedChanges.filter(change => ids.has(change.topicId) !== change.following),
      });
    } catch {
      if (owner === session) set({ error: true });
    } finally {
      if (owner === session) set({ loading: false });
    }
  },
  setFollowing: async (topicId, following) => {
    const userId = useAuthStore.getState().user?.userId;
    const state = get();
    if (!userId || state.userId !== userId || !state.loaded || state.pending.includes(topicId) || state.loading) return;
    const owner = session;
    set({ pending: [...state.pending, topicId], failedChanges: state.failedChanges.filter(change => change.topicId !== topicId) });
    try {
      await nakama.rpc('set_topic_follow', { topicId, following });
      if (owner !== session) return;
      set(current => ({
        newFollow: following ? topicId : current.newFollow === topicId ? null : current.newFollow,
        topicIds: following ? [...new Set([...current.topicIds, topicId])] : current.topicIds.filter(id => id !== topicId),
      }));
    } catch {
      if (owner === session) set(current => ({ failedChanges: [...current.failedChanges, { topicId, following }] }));
    } finally {
      if (owner === session) set(current => ({ pending: current.pending.filter(id => id !== topicId) }));
    }
  },
  retry: async topicId => {
    const change = get().failedChanges.find(item => item.topicId === topicId);
    if (change) await get().setFollowing(change.topicId, change.following);
    else if (get().error) await get().fetch(true);
  },
}));

useAuthStore.subscribe((state, previous) => {
  if (state.user?.userId !== previous.user?.userId || state.isAuthenticated !== previous.isAuthenticated) {
    session++;
    useTopicFollowStore.setState(empty);
  }
});
