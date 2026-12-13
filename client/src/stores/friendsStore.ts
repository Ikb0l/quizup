import { useCommunityStore } from './communityStore';
// Friends Store - Social features for Beneficial Knowledge
import { create } from 'zustand';
import nakama, { type PresenceUpdate, type ChallengeNotification } from '../shared/lib/nakama';
import { notifyIfAllowed } from '../lib/notifications';
import { useSettingsStore } from './settingsStore';
import { useGameStore } from './gameStore';
import { useSavedChallengeStore } from './savedChallengeStore';
import { useCategoryStore } from './categoryStore';
import { useNotificationStore } from './notificationStore';
import { usePlayerFollowStore } from './playerFollowStore';
import type { ChallengeFriendResult } from '../shared/types/challenge';

export interface Friend {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  online: boolean;
  lastActiveAt?: number;
  mmr: number;
  rankTier: string;
}

type SearchUser = { id?: string; userId?: string; username: string; displayName: string;
  avatarUrl?: string; mmr: number; rankTier: string };
const toSearchFriends = (users: SearchUser[]): Friend[] => users.flatMap((u) => {
  const id = u.userId || u.id;
  if (!id) return [];
  return [{ id, username: u.username, displayName: u.displayName || u.username,
    online: false, mmr: u.mmr ?? 1000, rankTier: u.rankTier || 'bronze',
    ...(u.avatarUrl ? { avatarUrl: u.avatarUrl } : {}) }];
});

export interface BlockedUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  blockedAt: number;
}

export interface FriendRequest {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  sentAt: number;
  type: 'incoming' | 'outgoing';
}

export interface ActivityItem {
  id: string;
  userId: string;
  username: string;
  avatarUrl?: string;
  type: 'match_win' | 'rank_up' | 'streak' | 'win_streak' | 'perfect_game';
  description: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

type FriendsTab = 'friends' | 'requests' | 'add' | 'blocked';

function refreshFriendRequestAlerts(userId: string) {
  const inbox = useNotificationStore.getState();
  for (const toast of inbox.toasts) {
    if (toast.type === 'friend_request' && toast.data?.fromUserId === userId) inbox.removeToast(toast.id);
  }
  // The database removes the receipt with the invitation. Refresh the badge
  // even if the invitation was handled in People without opening the inbox.
  void inbox.fetchNotifications(inbox.unreadOnly, { background: true });
}

interface FriendsState {
  // State
  currentTab: FriendsTab;
  requestView: 'received' | 'sent';
  friends: Friend[];
  blockedUsers: BlockedUser[];
  incomingRequests: FriendRequest[];
  outgoingRequests: FriendRequest[];
  activityFeed: ActivityItem[];
  activityLoading: boolean;
  activityError: boolean;
  searchResults: Friend[];
  searchQuery: string;
  searchError: string | null;
  searchNextCursor: string | null;
  isLoading: boolean;
  isSearching: boolean;
  isSendingFriendRequest: boolean;
  sendingFriendRequestTo: string | null;
  searchRequestId: number;
  error: string | null;

  // Challenge state (incoming)
  pendingChallenge: ChallengeNotification | null;
  challengeTimeout: ReturnType<typeof setTimeout> | null;
  isAcceptingChallenge: boolean;

  // Challenge state (outgoing) - for button disable safety
  hasPendingOutgoingChallenge: boolean;
  outgoingChallengeTargetId: string | null;
  outgoingChallengeId: string | null;
  outgoingChallengeTimeout: ReturnType<typeof setTimeout> | null;

  // Cooldown state - for rematch cooldown display
  cooldownEndTime: number | null;
  cooldownTargetId: string | null;
  cooldownInterval: ReturnType<typeof setInterval> | null;
  cooldownRemainingSeconds: number | null;

  // Presence subscription status
  isPresenceSubscribed: boolean;

  // Actions
  setTab: (tab: FriendsTab, direction?: 'received' | 'sent') => void;
  fetchFriends: () => Promise<void>;
  fetchRequests: () => Promise<void>;
  fetchActivityFeed: () => Promise<void>;
  fetchBlockedUsers: () => Promise<void>;
  searchUsers: (query: string) => Promise<void>;
  loadMoreSearchUsers: () => Promise<void>;
  sendFriendRequest: (userId: string) => Promise<void>;
  acceptRequest: (userId: string) => Promise<void>;
  rejectRequest: (userId: string) => Promise<void>;
  removeFriend: (userId: string) => Promise<void>;
  challengeFriend: (userId: string, category?: string) => Promise<ChallengeFriendResult>;
  handleOutgoingChallengeEvent: (event: { type: 'accepted' | 'declined' | 'expired'; challengeId: string; matchId?: string }) => void;
  blockUser: (userId: string) => Promise<void>;
  unblockUser: (userId: string) => Promise<void>;

  // Presence
  subscribeToPresence: () => void;
  unsubscribeFromPresence: () => void;
  handlePresenceUpdate: (updates: PresenceUpdate[]) => void;

  // Challenges
  handleIncomingChallenge: (challenge: ChallengeNotification, source?: 'review') => void;
  acceptChallenge: () => Promise<string | null>;
  declineChallenge: () => Promise<void>;
  clearPendingChallenge: () => void;

  clearSearch: () => void;
  clearError: () => void;
  cleanup: () => void;
}

let socialEpoch = 0;
let relationshipRevision = 0;
let friendFetchGeneration = 0;
let requestFetchGeneration = 0;
let blockedFetchGeneration = 0;
let activityFetchGeneration = 0;
let earlyOutgoingEvents: Array<{ type: 'accepted' | 'declined' | 'expired'; challengeId: string; matchId?: string }> = [];

interface OutgoingChallenge { challengeId: string; targetId: string; expiresAt: number }
const invitationKey = (owner: string) => 'iqb:outgoing-challenge:' + owner;
const challengeJoinGraceMs = 120_000; // Live friend matches wait up to two minutes for both players.

function restoreOutgoingChallenge(owner: string): OutgoingChallenge | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(invitationKey(owner)) || 'null');
    if (typeof value?.challengeId === 'string' && typeof value.targetId === 'string' &&
        Number.isFinite(value.expiresAt) && value.expiresAt + challengeJoinGraceMs > Date.now()) return value;
    sessionStorage.removeItem(invitationKey(owner));
  } catch { /* Storage is optional. */ }
  return null;
}

// The invitation belongs to the sending tab. A reload may lose the socket
// event before callbacks attach, so reconcile this exact ID with its owner.
function watchOutgoingChallenge(owner: string, invitation: OutgoingChallenge, restored = false) {
  const { challengeId, targetId, expiresAt } = invitation;
  const epoch = socialEpoch;
  const current = () => epoch === socialEpoch && nakama.getSession()?.user_id === owner
    && useFriendsStore.getState().outgoingChallengeId === challengeId;
  const schedule = () => {
    const remaining = expiresAt - Date.now();
    useFriendsStore.setState({ outgoingChallengeTimeout:
      setTimeout(check, remaining > 0 ? Math.min(5_000, Math.max(500, remaining)) : 5_000) });
  };
  async function check() {
    if (!current()) return;
    try {
      const status = await nakama.rpc<{ challengeId?: string; phase: string; matchId?: string }>(
        'get_matchmaking_status', { challengeId });
      if (!current()) return;
      if (status.challengeId === challengeId) {
        if (status.phase === 'matched' && status.matchId) {
          useFriendsStore.getState().handleOutgoingChallengeEvent({ type: 'accepted', challengeId, matchId: status.matchId });
        } else if (status.phase === 'idle') {
          useFriendsStore.getState().handleOutgoingChallengeEvent({ type: 'expired', challengeId });
        }
      }
    } catch { /* A transient disconnect is not a decline. */ }
    if (!current()) return;
    if (Date.now() >= expiresAt + challengeJoinGraceMs) {
      useFriendsStore.getState().handleOutgoingChallengeEvent({ type: 'expired', challengeId });
    } else schedule();
  }
  try { sessionStorage.setItem(invitationKey(owner), JSON.stringify(invitation)); } catch { /* Memory only. */ }
  useFriendsStore.setState({ hasPendingOutgoingChallenge: true, outgoingChallengeTargetId: targetId, outgoingChallengeId: challengeId });
  if (restored) void check();
  else schedule();
}

export const useFriendsStore = create<FriendsState>((set, get) => ({
  // Initial state
  currentTab: 'friends',
  requestView: 'received',
  friends: [],
  blockedUsers: [],
  incomingRequests: [],
  outgoingRequests: [],
  activityFeed: [], activityLoading: false, activityError: false,
  searchResults: [],
  searchQuery: '',
  searchError: null,
  searchNextCursor: null,
  isLoading: false,
  isSearching: false,
  isSendingFriendRequest: false,
  sendingFriendRequestTo: null,
  searchRequestId: 0,
  error: null,
  pendingChallenge: null,
  challengeTimeout: null,
  isAcceptingChallenge: false,
  hasPendingOutgoingChallenge: false,
  outgoingChallengeTargetId: null,
  outgoingChallengeId: null,
  outgoingChallengeTimeout: null,
  cooldownEndTime: null,
  cooldownTargetId: null,
  cooldownInterval: null,
  cooldownRemainingSeconds: null,
  isPresenceSubscribed: false,

  // Actions
  setTab: (tab, requestView = 'received') => {
    set({ currentTab: tab, requestView });
    if (tab === 'friends') {
      get().fetchFriends();
    }
  },

  fetchFriends: async () => {
    const epoch = socialEpoch;
    const revision = relationshipRevision;
    const request = ++friendFetchGeneration;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id
      && revision === relationshipRevision && request === friendFetchGeneration;
    set({ isLoading: true, error: null });
    try {
      const data = await nakama.rpc<{
        friends: Array<{
          userId: string;
          username: string;
          displayName: string;
          avatarUrl?: string;
          online: boolean;
          lastActiveAt?: number;
          mmr: number;
          rankTier: string;
        }>;
      }>('get_friends', {});
      if (!isCurrent()) {
        if (epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === friendFetchGeneration)
          set({ isLoading: false });
        return;
      }

      const previousFriends = get().friends;
      const friends: Friend[] = (data.friends || []).map(f => ({
        id: f.userId,
        username: f.username,
        displayName: f.displayName || f.username,
        avatarUrl: f.avatarUrl,
        online: f.online,
        lastActiveAt: f.lastActiveAt,
        mmr: f.mmr ?? 1000,
        rankTier: f.rankTier || 'bronze',
      }));

      // Sort: online first, then by MMR
      friends.sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.mmr - a.mmr;
      });

      const nextIds = new Set(friends.map(f => f.id));
      const removed = previousFriends.some(friend => !nextIds.has(friend.id));
      if (removed) ++activityFetchGeneration;
      set(state => ({ friends, isLoading: false, ...(removed ? {
        activityFeed: state.activityFeed.filter(item => nextIds.has(item.userId)), activityLoading: false,
      } : {}) }));

      const { isPresenceSubscribed } = get();
      if (isPresenceSubscribed) {
        const previousIds = new Set(previousFriends.map(f => f.id));
        const toFollow: string[] = [];
        const toUnfollow: string[] = [];

        nextIds.forEach((id) => {
          if (!previousIds.has(id)) toFollow.push(id);
        });
        previousIds.forEach((id) => {
          if (!nextIds.has(id)) toUnfollow.push(id);
        });

        if (toFollow.length > 0) {
          nakama.followUsers(toFollow).catch(console.error);
        }
        if (toUnfollow.length > 0) {
          nakama.unfollowUsers(toUnfollow).catch(console.error);
        }
      }
    } catch (error) {
      if (!isCurrent()) {
        if (epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === friendFetchGeneration)
          set({ isLoading: false });
        return;
      }
      console.error('Error fetching friends:', error);
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to fetch friends',
      });
    }
  },

  fetchRequests: async () => {
    const epoch = socialEpoch;
    const revision = relationshipRevision, request = ++requestFetchGeneration;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id
      && revision === relationshipRevision && request === requestFetchGeneration;
    set({ isLoading: true, error: null });
    try {
      const data = await nakama.rpc<{
        incoming: Array<{
          userId: string;
          username: string;
          displayName: string;
          avatarUrl?: string;
          sentAt: number;
        }>;
        outgoing: Array<{
          userId: string;
          username: string;
          displayName: string;
          avatarUrl?: string;
          sentAt: number;
        }>;
      }>('get_friend_requests', {});
      if (!isCurrent()) {
        if (epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === requestFetchGeneration) set({ isLoading: false });
        return;
      }

      const incomingRequests: FriendRequest[] = (data.incoming || []).map(r => ({
        id: `in_${r.userId}`,
        userId: r.userId,
        username: r.username,
        displayName: r.displayName || r.username,
        avatarUrl: r.avatarUrl,
        sentAt: r.sentAt,
        type: 'incoming',
      }));

      const outgoingRequests: FriendRequest[] = (data.outgoing || []).map(r => ({
        id: `out_${r.userId}`,
        userId: r.userId,
        username: r.username,
        displayName: r.displayName || r.username,
        avatarUrl: r.avatarUrl,
        sentAt: r.sentAt,
        type: 'outgoing',
      }));

      set({ incomingRequests, outgoingRequests, isLoading: false });
    } catch (error) {
      if (!isCurrent()) {
        if (epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === requestFetchGeneration) set({ isLoading: false });
        return;
      }
      console.error('Error fetching friend requests:', error);
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to fetch requests',
      });
    }
  },

  fetchActivityFeed: async () => {
    if (get().activityLoading) return;
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const request = ++activityFetchGeneration;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === activityFetchGeneration;
    set({ activityLoading: true, activityError: false });
    try {
      const data = await nakama.rpc<{ activities: (ActivityItem & { data?: Record<string, unknown> })[] }>('get_friend_activity', {});
      if (!isCurrent()) return;
      const normalized = (data.activities || []).map(item => {
        const metadata = item.metadata || item.data;
        // Older activity records have no id. Include the event, not just its owner.
        const id = item.id || item.type + ':' + item.timestamp + ':' + JSON.stringify(metadata || {});
        return { ...item, id, metadata };
      });
      const blocked = new Set(get().blockedUsers.map(user => user.id));
      const activityFeed = [...new Map(normalized.map(item => [item.userId + ':' + item.id, item])).values()]
        .filter(item => !blocked.has(item.userId)).slice(0, 20);
      set({ activityFeed, activityLoading: false });
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error fetching activity feed:', error);
      set({ activityLoading: false, activityError: true });
    }
  },

  searchUsers: async (query: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    if (query.length < 2) {
      set(state => ({ searchResults: [], searchQuery: query, searchNextCursor: null, searchError: null, isSearching: false, searchRequestId: state.searchRequestId + 1 }));
      return;
    }

    const requestId = get().searchRequestId + 1;
    set({ isSearching: true, searchQuery: query, searchNextCursor: null, searchError: null, searchRequestId: requestId });
    try {
      const data = await nakama.rpc<{
        users: SearchUser[];
        nextCursor?: string | null;
      }>('search_users', { query });
      if (!isCurrent()) return;

      const blocked = new Set(get().blockedUsers.map(user => user.id));
      const searchResults = toSearchFriends(data.users || []).filter(user => !blocked.has(user.id));

      if (get().searchRequestId !== requestId) {
        return;
      }

      set({ searchResults, searchNextCursor: data.nextCursor || null, isSearching: false });
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error searching users:', error);
      if (get().searchRequestId !== requestId) {
        return;
      }
      const errorMessage = error instanceof Error ? error.message : 'Failed to search users';
      set({ isSearching: false, searchResults: [], searchNextCursor: null, searchError: errorMessage });
    }
  },

  loadMoreSearchUsers: async () => {
    const { searchQuery, searchNextCursor, searchRequestId, isSearching } = get();
    if (!searchNextCursor || isSearching) return;
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    set({ isSearching: true, searchError: null });
    try {
      const data = await nakama.rpc<{ users: SearchUser[]; nextCursor?: string | null }>(
        'search_users', { query: searchQuery, cursor: searchNextCursor });
      if (epoch !== socialEpoch || owner !== nakama.getSession()?.user_id ||
          searchRequestId !== get().searchRequestId || searchQuery !== get().searchQuery) return;
      const incoming = toSearchFriends(data.users || []);
      set(state => {
        const known = new Set([...state.searchResults, ...state.blockedUsers].map(item => item.id));
        return { searchResults: [...state.searchResults, ...incoming.filter(item => !known.has(item.id))],
          searchNextCursor: data.nextCursor || null, isSearching: false };
      });
    } catch (error) {
      if (epoch !== socialEpoch || owner !== nakama.getSession()?.user_id ||
          searchRequestId !== get().searchRequestId || searchQuery !== get().searchQuery) return;
      set({ isSearching: false, searchError: error instanceof Error ? error.message : 'Failed to load more users' });
    }
  },

  sendFriendRequest: async (userId: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    const { friends, incomingRequests, outgoingRequests, isSendingFriendRequest } = get();

    // Prevent duplicate requests if already sending
    if (isSendingFriendRequest) return;

    const isFriend = friends.some(f => f.id === userId);
    const isPending = incomingRequests.some(r => r.userId === userId) ||
      outgoingRequests.some(r => r.userId === userId);
    if (isFriend || isPending) return;

    set({ isSendingFriendRequest: true, sendingFriendRequestTo: userId });

    try {
      await nakama.rpc('send_friend_request', { userId });
      if (!isCurrent()) return;
      ++relationshipRevision;
      const { searchResults } = get();
      const matched = searchResults.find(u => u.id === userId);
      if (matched) {
        const newRequest: FriendRequest = {
          id: `out_${userId}`,
          userId,
          username: matched.username,
          displayName: matched.displayName || matched.username,
          avatarUrl: matched.avatarUrl,
          sentAt: Date.now(),
          type: 'outgoing',
        };
        set((state) => ({
          outgoingRequests: [
            newRequest,
            ...state.outgoingRequests.filter(r => r.userId !== userId),
          ],
          isSendingFriendRequest: false,
          sendingFriendRequestTo: null,
        }));
      } else {
        set({ isSendingFriendRequest: false, sendingFriendRequestTo: null });
        get().fetchRequests();
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error sending friend request:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to send request';
      // Provide user-friendly error messages based on server response
      let friendlyMessage = errorMessage;
      if (errorMessage.toLowerCase().includes('block')) {
        friendlyMessage = 'Cannot send request - you may be blocked by this user';
      } else if (errorMessage.toLowerCase().includes('yourself')) {
        friendlyMessage = 'You cannot add yourself as a friend';
      } else if (errorMessage.toLowerCase().includes('not found')) {
        friendlyMessage = 'User not found';
      }
      set({ error: friendlyMessage, isSendingFriendRequest: false, sendingFriendRequestTo: null });
    }
  },

  acceptRequest: async (userId: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    try {
      // Get request info BEFORE the RPC call for optimistic update
      const { incomingRequests } = get();
      const request = incomingRequests.find(r => r.userId === userId);

      await nakama.rpc('accept_friend_request', { userId });
      if (!isCurrent()) return;
      ++relationshipRevision;
      refreshFriendRequestAlerts(userId);

      // Optimistically add to friends list immediately so user sees feedback
      if (request) {
        const newFriend: Friend = {
          id: request.userId,
          username: request.username,
          displayName: request.displayName,
          avatarUrl: request.avatarUrl,
          online: false,  // Will be updated by presence subscription
          mmr: 1000,      // Default, will be updated by fetchFriends
          rankTier: 'bronze',
        };
        set((state) => ({
          friends: [...state.friends, newFriend].sort((a, b) => {
            if (a.online !== b.online) return a.online ? -1 : 1;
            return b.mmr - a.mmr;
          }),
          incomingRequests: state.incomingRequests.filter(r => r.userId !== userId),
        }));

        // Follow new friend for presence updates if subscribed
        const { isPresenceSubscribed } = get();
        if (isPresenceSubscribed) {
          nakama.followUsers([userId]).catch(console.error);
        }
      } else {
        // Fallback: just remove from incoming requests
        set({
          incomingRequests: get().incomingRequests.filter(r => r.userId !== userId),
        });
      }

      // Background refresh to get accurate MMR/rank data (non-blocking)
      get().fetchFriends();
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error accepting friend request:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to accept request';
      let friendlyMessage = errorMessage;
      if (errorMessage.toLowerCase().includes('block')) {
        friendlyMessage = 'Cannot accept - you may be blocked by this user';
      } else if (errorMessage.toLowerCase().includes('no pending')) {
        friendlyMessage = 'Friend request no longer exists';
      }
      set({ error: friendlyMessage });
    }
  },

  rejectRequest: async (userId: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    try {
      const result = await nakama.rpc<{ alreadyFriends?: boolean }>('reject_friend_request', { userId });
      if (!isCurrent()) return;
      ++relationshipRevision;
      if (get().incomingRequests.some(request => request.userId === userId)) refreshFriendRequestAlerts(userId);
      set({
        incomingRequests: get().incomingRequests.filter(r => r.userId !== userId),
        outgoingRequests: get().outgoingRequests.filter(r => r.userId !== userId),
      });
      if (result?.alreadyFriends) void get().fetchFriends();
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error rejecting friend request:', error);
      set({
        error: error instanceof Error ? error.message : 'Failed to reject request',
      });
    }
  },

  removeFriend: async (userId: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    try {
      await nakama.rpc('remove_friend', { userId });
      if (!isCurrent()) return;
      ++relationshipRevision;
      ++activityFetchGeneration;
      set({
        friends: get().friends.filter(f => f.id !== userId),
        activityFeed: get().activityFeed.filter(item => item.userId !== userId),
        activityLoading: false,
      });
      try {
        await nakama.unfollowUsers([userId]);
        if (!isCurrent()) return;
      } catch {
        if (!isCurrent()) return;
        // Ignore unfollow errors
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error removing friend:', error);
      set({
        error: error instanceof Error ? error.message : 'Failed to remove friend',
      });
    }
  },

  challengeFriend: async (userId: string, category?: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    const state = get();

    // Safety: Block if already have pending outgoing challenge
    if (state.hasPendingOutgoingChallenge) {
      const message = 'You already have a pending challenge. Please wait for response or timeout.';
      set({ error: message });
      return { ok: false, message };
    }

    // Safety: Block if in cooldown for this user
    if (state.cooldownEndTime && state.cooldownTargetId === userId && Date.now() < state.cooldownEndTime) {
      const remainingSeconds = Math.ceil((state.cooldownEndTime - Date.now()) / 1000);
      const message = `Please wait ${remainingSeconds}s before challenging again`;
      set({ error: message });
      return { ok: false, message, cooldown: true };
    }

    // Clear any existing timeout
    if (state.outgoingChallengeTimeout) {
      clearTimeout(state.outgoingChallengeTimeout);
    }

    // Set pending state immediately to block button
    set({
      hasPendingOutgoingChallenge: true,
      outgoingChallengeTargetId: userId,
      outgoingChallengeId: null,
      error: null,
    });
    earlyOutgoingEvents = [];

    try {
      const gameState = useGameStore.getState();
      const queuedCategory = gameState.queueAllInCategory ? '' : (gameState.queueSubcategories[0] || '');
      const gameCategory = queuedCategory || gameState.matchCategory;
      const requestedCategory = typeof category === 'string' && category.trim()
        ? category.trim()
        : (gameCategory || '');
      const payload = requestedCategory ? { userId, category: requestedCategory } : { userId };

      const response = await nakama.rpc<{ challengeId: string; expiresAt?: number }>('challenge_friend', payload);
      if (!isCurrent()) return { ok: false, message: 'Account changed.' };
      if (!response.challengeId) throw new Error('Challenge creation returned no identity');
      if (!get().hasPendingOutgoingChallenge || get().outgoingChallengeTargetId !== userId) return { ok: false, message: 'Challenge superseded.' };
      if (!owner) throw new Error('Account changed.');
      watchOutgoingChallenge(owner, { challengeId: response.challengeId, targetId: userId,
        expiresAt: response.expiresAt || Date.now() + 60_000 });
      const queued = earlyOutgoingEvents;
      earlyOutgoingEvents = [];
      queued.filter(event => event.challengeId === response.challengeId)
        .forEach(event => get().handleOutgoingChallengeEvent(event));
      return { ok: true };
    } catch (error) {
      if (!isCurrent()) return { ok: false, message: 'Account changed.' };
      const errorMessage = error instanceof Error ? error.message : 'Failed to send challenge';
      console.error('Error challenging friend:', error);

      // Check if it's a cooldown error (format: "Error: COOLDOWN:XX" or "COOLDOWN:XX" where XX is seconds)
      const cooldownMatch = errorMessage.match(/COOLDOWN:(\d+)/);
      if (cooldownMatch) {
        const remainingSeconds = parseInt(cooldownMatch[1], 10) || 30;
        const cooldownEndTime = Date.now() + remainingSeconds * 1000;

        // Clear any existing cooldown interval
        if (state.cooldownInterval) {
          clearInterval(state.cooldownInterval);
        }

        set({
          hasPendingOutgoingChallenge: false,
          outgoingChallengeTargetId: null,
          outgoingChallengeId: null,
          outgoingChallengeTimeout: null,
          cooldownEndTime: cooldownEndTime,
          cooldownTargetId: userId,
          cooldownRemainingSeconds: remainingSeconds,
          error: null, // Don't show error - the button will show countdown
        });

        const updateCooldown = () => {
          if (Date.now() >= cooldownEndTime) {
            clearInterval(interval);
            set({
              cooldownEndTime: null,
              cooldownTargetId: null,
              cooldownInterval: null,
              cooldownRemainingSeconds: null,
            });
            return;
          }
          const nextRemaining = Math.max(0, Math.ceil((cooldownEndTime - Date.now()) / 1000));
          set({ cooldownRemainingSeconds: nextRemaining });
        };

        const interval = setInterval(updateCooldown, 1000);
        updateCooldown();
        set({ cooldownInterval: interval });
        return {
          ok: false,
          cooldown: true,
          message: `Please wait ${remainingSeconds}s before challenging again`,
        };
      } else {
        // Regular error
        set({
          hasPendingOutgoingChallenge: false,
          outgoingChallengeTargetId: null,
          outgoingChallengeId: null,
          outgoingChallengeTimeout: null,
          error: errorMessage,
        });
        return { ok: false, message: errorMessage };
      }
    }
  },

  // Block/Unblock users
  fetchBlockedUsers: async () => {
    const epoch = socialEpoch;
    const revision = relationshipRevision, request = ++blockedFetchGeneration;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id
      && revision === relationshipRevision && request === blockedFetchGeneration;
    set({ isLoading: true, error: null });
    try {
      const data = await nakama.rpc<{
        blockedUsers: Array<{
          userId: string;
          username: string;
          displayName: string;
          avatarUrl?: string;
          blockedAt: number;
        }>;
      }>('get_blocked_users', {});
      if (!isCurrent()) {
        if (epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === blockedFetchGeneration) set({ isLoading: false });
        return;
      }

      const blockedUsers: BlockedUser[] = (data.blockedUsers || []).map(u => ({
        id: u.userId,
        username: u.username,
        displayName: u.displayName || u.username,
        avatarUrl: u.avatarUrl,
        blockedAt: u.blockedAt,
      }));

      const blocked = new Set(blockedUsers.map(user => user.id));
      if (blockedUsers.some(user => !get().blockedUsers.some(previous => previous.id === user.id))) {
        useSavedChallengeStore.getState().discardLiveInvites(blocked);
        if (blocked.has(get().pendingChallenge?.fromUserId || '')) get().clearPendingChallenge();
      }
      set(state => ({
        blockedUsers, isLoading: false,
        searchResults: state.searchResults.filter(user => !blocked.has(user.id)),
        activityFeed: state.activityFeed.filter(item => !blocked.has(item.userId)),
      }));
    } catch (error) {
      if (!isCurrent()) {
        if (epoch === socialEpoch && owner === nakama.getSession()?.user_id && request === blockedFetchGeneration) set({ isLoading: false });
        return;
      }
      console.error('Error fetching blocked users:', error);
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to fetch blocked users',
      });
    }
  },

  blockUser: async (userId: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    try {
      await nakama.rpc('block_user', { userId });
      if (!isCurrent()) return;
      ++relationshipRevision;
      refreshFriendRequestAlerts(userId);
      useCommunityStore.getState().invalidate(true);
      void usePlayerFollowStore.getState().invalidatePlayer(userId);
      useSavedChallengeStore.getState().discardLiveInvites(new Set([userId]));
      const pending = get().pendingChallenge;
      if (pending?.fromUserId === userId) get().clearPendingChallenge();
      // Fence requests made before the block, even for a profile that has not
      // appeared in the local friends or search lists yet.
      ++activityFetchGeneration;
      const { friends, searchResults } = get();
      const knownUser = friends.find(f => f.id === userId) ||
        searchResults.find(u => u.id === userId);
      const blockedEntry = {
        id: userId,
        username: knownUser?.username || '',
        displayName: knownUser?.displayName || knownUser?.username || (pending?.fromUserId === userId ? pending.fromDisplayName : ''),
        avatarUrl: knownUser?.avatarUrl,
        blockedAt: Date.now(),
      };

      set((state) => ({
        friends: state.friends.filter(f => f.id !== userId),
        incomingRequests: state.incomingRequests.filter(r => r.userId !== userId),
        outgoingRequests: state.outgoingRequests.filter(r => r.userId !== userId),
        searchResults: state.searchResults.filter(user => user.id !== userId),
        searchRequestId: state.searchRequestId + 1, isSearching: false,
        activityFeed: state.activityFeed.filter(item => item.userId !== userId),
        activityLoading: false,
        blockedUsers: [blockedEntry, ...state.blockedUsers.filter(u => u.id !== userId)],
      }));
      // Unfollow for presence
      try {
        await nakama.unfollowUsers([userId]);
        if (!isCurrent()) return;
      } catch {
        if (!isCurrent()) return;
        // Ignore unfollow errors
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error blocking user:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to block user';
      let friendlyMessage = errorMessage;
      if (errorMessage.toLowerCase().includes('yourself')) {
        friendlyMessage = 'You cannot block yourself';
      } else if (errorMessage.toLowerCase().includes('not found')) {
        friendlyMessage = 'User not found';
      }
      set({ error: friendlyMessage });
    }
  },

  unblockUser: async (userId: string) => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    try {
      await nakama.rpc('unblock_user', { userId });
      if (!isCurrent()) return;
      ++relationshipRevision;
      set({
        blockedUsers: get().blockedUsers.filter(u => u.id !== userId),
      });
      void usePlayerFollowStore.getState().fetchSummary(userId, true);
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error unblocking user:', error);
      set({
        error: error instanceof Error ? error.message : 'Failed to unblock user',
      });
    }
  },

  // Presence management
  subscribeToPresence: () => {
    const { friends, isPresenceSubscribed } = get();
    if (isPresenceSubscribed) return;

    // Set flag IMMEDIATELY to prevent race condition with concurrent calls
    set({ isPresenceSubscribed: true });

    // Set up social callbacks
    nakama.setSocialEventCallbacks({
      onPresenceUpdate: (updates) => {
        get().handlePresenceUpdate(updates);
      },
      onChallenge: (challenge) => {
        get().handleIncomingChallenge(challenge);
      },
      onChallengeAccepted: data => get().handleOutgoingChallengeEvent({ type: 'accepted', ...data }),
      onChallengeDeclined: data => get().handleOutgoingChallengeEvent({ type: 'declined', ...data }),
      onChallengeExpired: data => get().handleOutgoingChallengeEvent({ type: 'expired', ...data }),
    });
    const owner = nakama.getSession()?.user_id;
    if (owner && !get().hasPendingOutgoingChallenge) {
      const invitation = restoreOutgoingChallenge(owner);
      if (invitation) watchOutgoingChallenge(owner, invitation, true);
    }

    // Follow all friends for presence updates
    const friendIds = friends.map(f => f.id);
    if (friendIds.length > 0) {
      nakama.followUsers(friendIds).catch(console.error);
    }
    // Note: isPresenceSubscribed already set at start to prevent race conditions
  },

  handleOutgoingChallengeEvent: event => {
    const state = get();
    if (!state.hasPendingOutgoingChallenge) return;
    if (!state.outgoingChallengeId) {
      if (earlyOutgoingEvents.length < 8) earlyOutgoingEvents.push(event);
      return;
    }
    if (event.challengeId !== state.outgoingChallengeId) return;
    // The owner probe will offer this assignment again after the timed round.
    if (event.type === 'accepted' && useSavedChallengeStore.getState().playingId) return;
    const owner = nakama.getSession()?.user_id;
    try { if (owner) sessionStorage.removeItem(invitationKey(owner)); } catch { /* Memory only. */ }
    if (state.outgoingChallengeTimeout) clearTimeout(state.outgoingChallengeTimeout);
    set({ hasPendingOutgoingChallenge: false, outgoingChallengeTargetId: null,
      outgoingChallengeId: null, outgoingChallengeTimeout: null });
    if (event.type !== 'accepted' || !event.matchId) return;
    const epoch = socialEpoch;
    const gameStore = useGameStore.getState();
    if (gameStore.matchId === event.matchId || !['idle', 'selecting'].includes(gameStore.phase)) return;
    void gameStore.joinDirectMatch(event.matchId).catch(() => {
      if (epoch === socialEpoch && owner === nakama.getSession()?.user_id)
        useGameStore.setState({ phase: 'error', error: 'Failed to join challenge match', matchJoinInProgress: false });
    });
  },

  unsubscribeFromPresence: () => {
    const { friends, isPresenceSubscribed } = get();
    if (!isPresenceSubscribed) return;

    // Clear only friends/presence callbacks without affecting other listeners (e.g. notifications).
    nakama.setSocialEventCallbacks({
      onPresenceUpdate: undefined,
      onChallenge: undefined,
      onChallengeAccepted: undefined,
      onChallengeDeclined: undefined,
      onChallengeExpired: undefined,
    });

    // Unfollow all friends
    const friendIds = friends.map(f => f.id);
    if (friendIds.length > 0) {
      nakama.unfollowUsers(friendIds).catch(console.error);
    }

    set({ isPresenceSubscribed: false });
  },

  handlePresenceUpdate: (updates: PresenceUpdate[]) => {
    set((state) => {
      const updatedFriends = [...state.friends];

      for (const update of updates) {
        const friendIndex = updatedFriends.findIndex(f => f.id === update.userId);
        if (friendIndex !== -1) {
          updatedFriends[friendIndex] = {
            ...updatedFriends[friendIndex],
            online: update.online,
            // Update lastActiveAt when going offline (that's when they were last active)
            // Keep current time for online users too for consistency
            lastActiveAt: Date.now(),
          };
        }
      }

      // Re-sort: online first, then by MMR
      updatedFriends.sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.mmr - a.mmr;
      });

      return { friends: updatedFriends };
    });
  },

  // Challenge handling
  handleIncomingChallenge: (challenge: ChallengeNotification, source) => {
    if (challenge.expiresAt <= Date.now() || get().blockedUsers.some(user => user.id === challenge.fromUserId)) return;
    const { settings } = useSettingsStore.getState();
    if (source !== 'review' && !settings.challengeNotification) return;
    const gamePhase = useGameStore.getState().phase;
    // Safety: Check if already have a pending incoming challenge (queue - ignore new)
    const { pendingChallenge, challengeTimeout } = get();
    const canShowModal = ['idle', 'selecting', 'ended'].includes(gamePhase) && !pendingChallenge;

    const categoryLabel = challenge.category
      ? (useCategoryStore.getState().categories.find((cat) => cat.id === challenge.category)?.name || challenge.category)
      : '';

    if (source !== 'review') notifyIfAllowed('New challenge', {
      preferences: settings,
      body: categoryLabel ? `Category: ${categoryLabel}` : 'Open the app to respond.',
      tag: `challenge-${challenge.challengeId}`,
      onlyWhenHidden: true,
    });

    if (!canShowModal) {
      if (source !== 'review' && typeof document !== 'undefined' && !document.hidden) {
        useNotificationStore.getState().addToast({
          type: 'friend_challenge',
          title: 'New challenge',
          body: categoryLabel ? `Category: ${categoryLabel}` : 'Open the app to respond.',
          data: { ...challenge },
          icon: String.fromCodePoint(0x1F3AF),
          duration: 5000,
        });
      }
      return;
    }

    // Clear any existing timeout (shouldn't happen with above check, but be safe)
    if (challengeTimeout) {
      clearTimeout(challengeTimeout);
    }

    // Set timeout for challenge expiry with bounds checking for clock drift
    const timeUntilExpiry = challenge.expiresAt - Date.now();
    // Clamp between 1 second and 2 minutes (reasonable bounds for challenge expiry)
    const MIN_TIMEOUT_MS = 1000;
    const MAX_TIMEOUT_MS = 120000;
    const clampedTimeout = Math.max(MIN_TIMEOUT_MS, Math.min(timeUntilExpiry, MAX_TIMEOUT_MS));

    const timeout = setTimeout(() => {
      // A reply may arrive after the countdown even when the server accepted
      // the invitation in time. Let the outstanding request settle first.
      if (!get().isAcceptingChallenge && get().pendingChallenge?.challengeId === challenge.challengeId) get().clearPendingChallenge();
    }, clampedTimeout);

    set({
      pendingChallenge: challenge,
      challengeTimeout: timeout,
      isAcceptingChallenge: false,
    });
  },

  acceptChallenge: async () => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    const { pendingChallenge, challengeTimeout, isAcceptingChallenge } = get();
    // Prevent double-acceptance race condition
    if (!pendingChallenge || isAcceptingChallenge) return null;

    // Set flag immediately to prevent concurrent calls
    set({ isAcceptingChallenge: true });

    try {
      const result = await nakama.acceptChallenge(pendingChallenge.challengeId);
      if (!isCurrent()) return null;
      if (get().pendingChallenge?.challengeId !== pendingChallenge.challengeId) return null;

      if (result.success === false) {
        const reasonMessage = result.reason === 'auto_declined_busy'
          ? 'You are already in a match. Finish it before accepting challenges.'
          : 'Challenge could not be accepted. Please try again.';
        throw new Error(reasonMessage);
      }

      if (!result.matchId) {
        throw new Error('Failed to accept challenge');
      }

      // Clear timeout and challenge
      if (challengeTimeout) {
        clearTimeout(challengeTimeout);
      }
      set({ pendingChallenge: null, challengeTimeout: null, isAcceptingChallenge: false });

      return result.matchId;
    } catch (error) {
      if (!isCurrent()) return null;
      if (get().pendingChallenge?.challengeId !== pendingChallenge.challengeId) return null;
      const message = error instanceof Error ? error.message : 'Failed to accept challenge';
      console.error('Error accepting challenge:', error);
      const shouldClear =
        pendingChallenge.expiresAt <= Date.now() ||
        message.toLowerCase().includes('challenge not found') ||
        message.toLowerCase().includes('no longer pending') ||
        message.toLowerCase().includes('expired') ||
        message.toLowerCase().includes('declined');
      if (shouldClear) {
        if (challengeTimeout) {
          clearTimeout(challengeTimeout);
        }
        const lowered = message.toLowerCase();
        const toastMessage = lowered.includes('declined')
          ? 'This challenge was declined.'
          : lowered.includes('expired')
            ? 'This challenge expired.'
            : 'This challenge is no longer available.';
        useNotificationStore.getState().addToast({
          type: 'friend_challenge',
          title: 'Challenge ended',
          body: toastMessage,
          duration: 4000,
        });
        set({
          pendingChallenge: null,
          challengeTimeout: null,
          error: null,
          isAcceptingChallenge: false,
        });
        return null;
      }
      set({
        error: message,
        isAcceptingChallenge: false,
      });
      return null;
    }
  },

  declineChallenge: async () => {
    const epoch = socialEpoch;
    const owner = nakama.getSession()?.user_id;
    const isCurrent = () => epoch === socialEpoch && owner === nakama.getSession()?.user_id;
    const { pendingChallenge, challengeTimeout } = get();
    if (!pendingChallenge) return;

    try {
      await nakama.declineChallenge(pendingChallenge.challengeId);
      if (!isCurrent()) return;
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error declining challenge:', error);
    } finally {
      if (isCurrent() && get().pendingChallenge?.challengeId === pendingChallenge.challengeId) {
        if (challengeTimeout) clearTimeout(challengeTimeout);
        set({ pendingChallenge: null, challengeTimeout: null });
      }
    }
  },

  clearPendingChallenge: () => {
    const { challengeTimeout } = get();
    if (challengeTimeout) {
      clearTimeout(challengeTimeout);
    }
    set({ pendingChallenge: null, challengeTimeout: null, isAcceptingChallenge: false });
  },

  clearSearch: () => {
    set(state => ({ searchResults: [], searchQuery: '', searchNextCursor: null, searchError: null, isSearching: false, searchRequestId: state.searchRequestId + 1 }));
  },

  clearError: () => {
    set({ error: null });
  },

  cleanup: () => {
    ++socialEpoch;
    ++relationshipRevision;
    ++friendFetchGeneration;
    ++requestFetchGeneration;
    ++blockedFetchGeneration;
    earlyOutgoingEvents = [];
    const state = get();

    // Clear challenge timeout
    if (state.challengeTimeout) {
      clearTimeout(state.challengeTimeout);
    }

    // Clear outgoing challenge timeout
    if (state.outgoingChallengeTimeout) {
      clearTimeout(state.outgoingChallengeTimeout);
    }

    // Clear cooldown interval
    if (state.cooldownInterval) {
      clearInterval(state.cooldownInterval);
    }

    // Discard all account-owned data as well as pending challenge work.
    set({
      currentTab: 'friends',
      requestView: 'received',
      friends: [], blockedUsers: [], incomingRequests: [], outgoingRequests: [],
      activityFeed: [], activityLoading: false, activityError: false, searchResults: [], searchQuery: '', searchNextCursor: null, searchError: null,
      isLoading: false, isSearching: false, isSendingFriendRequest: false,
      sendingFriendRequestTo: null, searchRequestId: state.searchRequestId + 1,
      error: null, isAcceptingChallenge: false, isPresenceSubscribed: false,
      challengeTimeout: null,
      outgoingChallengeTimeout: null,
      cooldownInterval: null,
      pendingChallenge: null,
      hasPendingOutgoingChallenge: false,
      outgoingChallengeTargetId: null,
      outgoingChallengeId: null,
      cooldownEndTime: null,
      cooldownTargetId: null,
      cooldownRemainingSeconds: null,
    });
  },
}));

export default useFriendsStore;
