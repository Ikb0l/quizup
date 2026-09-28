import { useEffect } from 'react';
import { communityKey, emptyCommunityEntry, useCommunityStore, type CommunityEntry } from '../stores/communityStore';
import type { CommunityReadRequest } from '../shared/types/community';
import { useAuthStore } from '../stores/authStore';
import { useFriendsStore } from '../stores/friendsStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import { useNotificationStore } from '../stores/notificationStore';
import { usePlayerFollowStore } from '../stores/playerFollowStore';
import nakama from '../shared/lib/nakama';

// Reset the generation synchronously, before pending RPC continuations can navigate.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.userId !== previous.user?.userId || state.isAuthenticated !== previous.isAuthenticated) {
    useCommunityStore.getState().setOwner(state.isAuthenticated ? state.user?.userId || null : null);
  }
});

export function useCommunityRead<T>(request: CommunityReadRequest, enabled = true) {
  const key = communityKey(request);
  const currentOwner = useAuthStore(s => s.isAuthenticated ? s.user?.userId || null : null);
  const entry = useCommunityStore(s => s.entries[key] || emptyCommunityEntry) as CommunityEntry<T>;
  const owner = useCommunityStore(s => s.ownerId), version = useCommunityStore(s => s.version);
  useEffect(() => { if (enabled && owner && owner === currentOwner && entry.stale && !entry.loading) void useCommunityStore.getState().read(JSON.parse(key).reduce((out: Record<string, unknown>, [k,v]: [string, unknown]) => ({ ...out, [k]: v }), {})); }, [key, enabled, owner, currentOwner, version, entry.stale, entry.loading]);
  return { ...(owner === currentOwner ? entry : emptyCommunityEntry as CommunityEntry<T>), refresh: () => useCommunityStore.getState().read(request, false, true), more: () => useCommunityStore.getState().read(request, true) };
}
export function useCommunitySync() {
  const owner = useAuthStore(s => s.isAuthenticated ? s.user?.userId || null : null);
  useEffect(() => {
    useCommunityStore.getState().setOwner(owner);
    const refresh = () => { if (!document.hidden) useCommunityStore.getState().invalidate(); };
    const visibility = () => { if (!document.hidden) refresh(); };
    window.addEventListener('focus', refresh); window.addEventListener('online', refresh); document.addEventListener('visibilitychange', visibility);
    const connection = nakama.onConnectionStateChange(state => { if (state === 'connected') refresh(); });
    const notifications = useNotificationStore.subscribe((s,p) => {
      if (s.notifications === p.notifications) return;
      const previous = new Set(p.notifications.map(n => n.id));
      // Marking an inbox item read does not change any post or comment.
      if (s.notifications.some(n => !previous.has(n.id) && (n.type === 'community' || n.type.startsWith('community_')))) refresh();
    });
    const blocks = useFriendsStore.subscribe((s,p) => { if (s.blockedUsers !== p.blockedUsers) useCommunityStore.getState().invalidate(true); });
    const topics = useTopicFollowStore.subscribe((s,p) => { if (s.topicIds !== p.topicIds) useCommunityStore.getState().invalidate(); });
    const players = usePlayerFollowStore.subscribe((s,p) => {
      if (s.relations !== p.relations && Object.entries(s.relations).some(([id, relation]) => p.relations[id] && relation?.following !== p.relations[id]?.following)) useCommunityStore.getState().invalidate();
    });
    return () => { connection(); notifications(); blocks(); topics(); players(); window.removeEventListener('focus', refresh); window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', visibility); useCommunityStore.getState().setOwner(null); };
  }, [owner]);
}
