import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import { useAuthStore } from './authStore';

interface TopicFollowState {
  userId: string | null;
  topicIds: string[];
  loading: boolean;
  loaded: boolean;
  pending: string[];
  error: boolean;
  fetch: (force?: boolean) => Promise<void>;
  setFollowing: (topicId: string, following: boolean) => Promise<void>;
}
export const useTopicFollowStore = create<TopicFollowState>((set, get) => ({
  userId: null, topicIds: [], loading: false, loaded: false, pending: [], error: false,
  fetch: async (force = false) => {
    const userId = useAuthStore.getState().user?.userId;
    if (!userId || get().pending.length > 0) return;
    if (get().userId === userId && (get().loading || (get().loaded && !force))) return;
    if (get().userId !== userId) set({ userId, topicIds: [], pending: [], loaded: false });
    set({ loading: true, error: false });
    try {
      const data = await nakama.rpc<{ topicIds: string[] }>('get_topic_follows', {});
      if (useAuthStore.getState().user?.userId !== userId) return;
      // Do not let a background read overwrite a follow currently being saved.
      const pending = get().pending;
      set({ topicIds: [...new Set([
        ...data.topicIds.filter(id => !pending.includes(id)),
        ...get().topicIds.filter(id => pending.includes(id)),
      ])], loaded: true });
    } catch {
      if (get().userId === userId) set({ error: true });
    } finally {
      if (get().userId === userId) set({ loading: false });
    }
  },
  setFollowing: async (topicId, following) => {
    const userId = useAuthStore.getState().user?.userId;
    if (!userId || get().userId !== userId || !get().loaded || get().pending.includes(topicId) || get().loading) return;
    set(state => ({ pending: [...state.pending, topicId], error: false }));
    try {
      await nakama.rpc('set_topic_follow', { topicId, following });
      if (useAuthStore.getState().user?.userId !== userId) return;
      set(state => ({
        topicIds: following ? [...new Set([...state.topicIds, topicId])] : state.topicIds.filter(id => id !== topicId),
      }));
    } catch {
      if (get().userId === userId) set({ error: true });
    } finally {
      if (get().userId === userId) set(state => ({ pending: state.pending.filter(id => id !== topicId) }));
    }
  },
}));
// Private account state must never survive an account switch.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.userId !== previous.user?.userId) {
    useTopicFollowStore.setState({ userId: null, topicIds: [], loaded: false, loading: false, pending: [], error: false });
  }
});
