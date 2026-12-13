// Notification Store
import { create } from 'zustand';
import i18n from '../lib/i18n';
import nakama from '../shared/lib/nakama';
import { useTournamentStore } from './tournamentStore';
import { useGameStore } from './gameStore';
import { useSavedChallengeStore } from './savedChallengeStore';

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: Record<string, unknown> | null;
  actionUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

// Toast notification for real-time display
export interface ToastNotification {
  id: string;
  type: string;
  title: string;
  body?: string;
  icon?: string;
  duration?: number;
  data?: Record<string, unknown>;
  dedupeKey?: string;
}

// Types that should show toast notifications
const TOAST_NOTIFICATION_TYPES = [
  'friend_request',
  'saved_challenge_invitation', 'saved_challenge_completed', 'saved_challenge_reminder',
  'tournament_match_ready',
  'tournament_reminder_1h',
  'tournament_reminder_15m',
  'tournament_eliminated',
  'tournament_victory',
  'tournament_match_forfeit_win',
  'tournament_match_forfeit_loss',
  'tournament_ready_check',
  'tournament_new',
  'category_new',
  'online_threshold',
];

// Types that should count toward unread inbox badge
const INBOX_NOTIFICATION_TYPES = [
  'tournament_reminder',
  'tournament_start',
  'tournament_starting',
  'tournament_match_ready',
  'tournament_result',
  'match_result',
  'progression_reward',
  'tournament_reminder_1h',
  'tournament_reminder_15m',
  'tournament_ready_check',
  'tournament_match_forfeit_win',
  'tournament_match_forfeit_loss',
  'tournament_eliminated',
  'tournament_victory',
  'tournament_complete',
  'tournament_new',
  'friend_challenge',
  'friend_request',
  'friend_accepted',
  'streak_reminder',
  'season_start',
  'season_end',
  'rank_up',
  'rank_down',
  'donation_thanks',
  'category_new',
  'online_threshold',
  'system',
  'admin_message',
];

function shouldCountUnread(type: string, content: Record<string, unknown>): boolean {
  const inboxFlag = content?.inbox as boolean | undefined;
  if (inboxFlag === true) return true;
  if (inboxFlag === false) return false;
  return INBOX_NOTIFICATION_TYPES.includes(type) || type.startsWith('tournament_') || type.startsWith('saved_challenge_') || type === 'community' || type.startsWith('community_');
}

function isTournamentNotificationType(type: string): boolean {
  return type.startsWith('tournament_');
}

// Icons for toast notifications
const TOAST_ICONS: Record<string, string> = {
  tournament_match_ready: '\u{2694}\u{FE0F}',
  tournament_reminder_1h: '\u{23F0}',
  tournament_reminder_15m: '\u{1F514}',
  tournament_eliminated: '\u{1F494}',
  tournament_victory: '\u{1F3C6}',
  tournament_match_forfeit_win: '\u{2705}',
  tournament_match_forfeit_loss: '\u{274C}',
  tournament_ready_check: '\u{1F3AE}',
  tournament_new: '\u{1F3C1}',
  category_new: '\u{1F4DA}',
  online_threshold: '\u{1F465}',
};

export const NOTIFICATION_PAGE_SIZE = 20;
const MAX_TOASTS = 3;
type FetchOptions = { page?: number; latest?: boolean; background?: boolean };
type FailedAction = { kind: 'fetch'; page: number } | { kind: 'read'; id: string };
interface NotificationPage { notifications: Notification[]; unreadCount: number; nextCursor?: string | null }

interface NotificationState {
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  isLoadingMore: boolean;
  unreadOnly: boolean;
  nextCursor: string | null;
  pageIndex: number;
  pageCursors: (string | null)[];
  latestAvailable: boolean;
  pendingRead: string | null;
  failedAction: FailedAction | null;
  error: string | null;

  // Toast notifications (real-time)
  toasts: ToastNotification[];

  // Actions
  fetchNotifications: (unreadOnly?: boolean, options?: FetchOptions) => Promise<void>;
  nextPage: () => Promise<void>;
  previousPage: () => Promise<void>;
  retry: () => Promise<void>;
  markAsRead: (notificationId: string | 'all') => Promise<boolean>;
  registerPushToken: (token: string, platform: string) => Promise<void>;
  addToast: (toast: Omit<ToastNotification, 'id'>) => void;
  removeToast: (id: string) => void;
  handleIncomingNotification: (notification: { id: string; type: string; content: Record<string, unknown>; createdAt?: string }) => void;
  subscribeToNotifications: () => () => void;
  reset: () => void;
}

export const useNotificationStore = create<NotificationState>((set, get) => {
  let epoch = 0;
  let requestVersion = 0;
  let refreshQueued = false;
  let tournamentRefreshQueued = false;
  let challengesRefreshQueued = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const seenEvents = new Set<string>();
  const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const scheduleRefresh = () => {
    if (refreshTimer !== null) return;
    const currentEpoch = epoch;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (currentEpoch !== epoch) return;
      void get().fetchNotifications(get().unreadOnly, { background: true });
      if (challengesRefreshQueued) {
        challengesRefreshQueued = false;
        void useSavedChallengeStore.getState().fetchList({ background: true });
      }
      if (tournamentRefreshQueued) {
        tournamentRefreshQueued = false;
        const tournamentStore = useTournamentStore.getState();
        void tournamentStore.fetchTournaments(tournamentStore.lastStatusFilter || undefined, { background: true });
        void tournamentStore.fetchMyTournaments({ background: true });
        void tournamentStore.fetchCurrentTournamentAction({ background: true });
        void tournamentStore.fetchSpectatorMatches({ background: true });
      }
    }, 1000);
  };
  return {
  notifications: [],
  unreadCount: 0,
  isLoading: false,
  isLoadingMore: false,
  unreadOnly: false,
  nextCursor: null, pageIndex: 0, pageCursors: [null], latestAvailable: false,
  pendingRead: null,
  failedAction: null,
  error: null,
  toasts: [],

  fetchNotifications: async (unreadOnly = get().unreadOnly, options = {}) => {
    const previous = get();
    const changedFilter = previous.unreadOnly !== unreadOnly;
    const page = changedFilter || options.latest ? 0 : options.page ?? previous.pageIndex;
    if (!Number.isInteger(page) || page < 0 || (page > 0 && !previous.pageCursors[page])) return;
    const background = options.background === true && !changedFilter;
    if (options.page !== undefined && (previous.isLoading || previous.isLoadingMore || previous.pendingRead)) return;
    if (previous.pendingRead || (background && (previous.isLoading || previous.isLoadingMore))) {
      refreshQueued = true;
      if (changedFilter) set({ unreadOnly, notifications: [], nextCursor: null, pageIndex: 0, pageCursors: [null], latestAvailable: false });
      return;
    }
    const currentEpoch = epoch;
    const version = ++requestVersion;
    const cursor = page === 0 ? null : previous.pageCursors[page];
    set({
      unreadOnly, isLoading: true, isLoadingMore: page !== previous.pageIndex,
      ...(changedFilter ? { notifications: [], nextCursor: null, pageIndex: 0, pageCursors: [null], latestAvailable: false } : {}),
      ...(previous.failedAction?.kind === 'read' ? {} : { error: null, failedAction: null }),
    });
    try {
      const data = await nakama.rpc<NotificationPage>('get_notifications', {
        unreadOnly, limit: NOTIFICATION_PAGE_SIZE, ...(cursor ? { cursor } : {}),
      });
      if (epoch !== currentEpoch || version !== requestVersion) return;
      // One request is one visible page. Realtime refreshes never crawl history
      // or append a backlog while someone is reading older notifications.
      const notifications = [...new Map((data.notifications || []).map(item => [item.id, item])).values()]
        .filter(item => !unreadOnly || !item.isRead).slice(0, NOTIFICATION_PAGE_SIZE);
      const pageCursors = page === 0 ? [null] : previous.pageCursors.slice(0, page + 1);
      const nextCursor = data.nextCursor && !pageCursors.includes(data.nextCursor) ? data.nextCursor : null;
      if (nextCursor) pageCursors.push(nextCursor);
      set({
        notifications, unreadCount: Math.max(0, Number(data.unreadCount) || 0),
        nextCursor, pageIndex: page, pageCursors,
        ...(page === 0 ? { latestAvailable: false } : {}),
        isLoading: false, isLoadingMore: false,
      });
    } catch (error) {
      if (epoch !== currentEpoch || version !== requestVersion) return;
      console.error('Error fetching notifications:', error);
      set({ error: 'Failed to load notifications', failedAction: { kind: 'fetch', page }, isLoading: false, isLoadingMore: false });
    } finally {
      if (epoch === currentEpoch && version === requestVersion && refreshQueued) {
        refreshQueued = false;
        scheduleRefresh();
      }
    }
  },

  nextPage: async () => { if (get().nextCursor) await get().fetchNotifications(get().unreadOnly, { page: get().pageIndex + 1 }); },
  previousPage: async () => { if (get().pageIndex > 0) await get().fetchNotifications(get().unreadOnly, { page: get().pageIndex - 1 }); },

  retry: async () => {
    const action = get().failedAction;
    if (action?.kind === 'read') await get().markAsRead(action.id);
    else await get().fetchNotifications(get().unreadOnly, { page: action?.page ?? get().pageIndex });
  },

  markAsRead: async (notificationId) => {
    if (get().pendingRead) return false;
    const currentEpoch = epoch;
    refreshQueued = refreshQueued || get().isLoading || get().isLoadingMore;
    ++requestVersion; // A fetch begun before this write cannot undo the read state.
    const targets = new Set(get().notifications.filter(item => !item.isRead && (notificationId === 'all' || item.id === notificationId)).map(item => item.id));
    set({ pendingRead: notificationId, error: null, failedAction: null, isLoading: false, isLoadingMore: false });
    try {
      const result = await nakama.rpc<{ success: boolean; unreadCount?: number }>('mark_notification_read',
        notificationId === 'all' ? { all: true } : { notificationId });
      if (epoch !== currentEpoch) return false;
      if (!result.success) throw new Error('Read status was not confirmed');
      set({
        notifications: get().notifications.map(item => targets.has(item.id) ? { ...item, isRead: true } : item)
          .filter(item => !get().unreadOnly || !item.isRead),
        unreadCount: typeof result.unreadCount === 'number' ? result.unreadCount : Math.max(0, get().unreadCount - targets.size),
      });
      if (typeof result.unreadCount !== 'number') refreshQueued = true;
      return true;
    } catch (error) {
      if (epoch !== currentEpoch) return false;
      console.error('Error marking notification as read:', error);
      set({ error: 'Failed to mark notification as read', failedAction: { kind: 'read', id: notificationId } });
      return false;
    } finally {
      if (epoch === currentEpoch) {
        set({ pendingRead: null });
        if (refreshQueued) { refreshQueued = false; scheduleRefresh(); }
      }
    }
  },

  registerPushToken: async (token: string, platform: string) => {
    try {
      await nakama.rpc('register_push_token', { token, platform });
    } catch (error) {
      console.error('Error registering push token:', error);
    }
  },

  addToast: (toast) => {
    const identity = toast.data?.deliveryId || toast.data?.challengeId || toast.data?.matchId || toast.data?.tournamentId || toast.data?.peerId || toast.data?.categoryKey;
    const dedupeKey = toast.dedupeKey || (identity ? toast.type + ':' + String(identity) : toast.type + ':' + toast.title);
    const existing = get().toasts.find(item => item.dedupeKey === dedupeKey);
    const id = existing?.id || `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (existing) clearTimeout(toastTimers.get(id));
    const duration = Math.max(1000, Math.min(10000, toast.duration || 5000));
    const toasts = [...get().toasts.filter(item => item.id !== id), {
      ...toast, id, dedupeKey, icon: toast.icon || TOAST_ICONS[toast.type] || String.fromCodePoint(0x1F4EC), duration,
    }].slice(-MAX_TOASTS);
    for (const item of get().toasts) if (!toasts.some(next => next.id === item.id)) {
      clearTimeout(toastTimers.get(item.id)); toastTimers.delete(item.id);
    }
    set({ toasts });
    toastTimers.set(id, setTimeout(() => get().removeToast(id), duration));
  },

  removeToast: (id: string) => {
    clearTimeout(toastTimers.get(id)); toastTimers.delete(id);
    set({ toasts: get().toasts.filter(t => t.id !== id) });
  },

  handleIncomingNotification: (notification) => {
    const { type, content } = notification;
    const receipt = content.deliveryId || content.campaignId || content.eventKey;
    const eventKey = receipt ? type + ':' + String(receipt) : notification.id;
    if (eventKey && seenEvents.has(eventKey)) return;
    if (eventKey) seenEvents.add(eventKey);
    if (seenEvents.size > 500) seenEvents.delete(seenEvents.values().next().value!);
    // Durable transport events may be replayed on reconnect. They still refresh
    // the inbox, but old events must not produce another parade of toast alerts.
    const createdAt = notification.createdAt || content.createdAt;
    const createdMs = typeof createdAt === 'number' ? createdAt : typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
    const fresh = !Number.isFinite(createdMs) || Math.abs(Date.now() - createdMs) < 120000;
    if (shouldCountUnread(type, content)) {
      if (get().pageIndex > 0 && fresh) set({ latestAvailable: true });
      scheduleRefresh();
    }
    if (fresh && TOAST_NOTIFICATION_TYPES.includes(type)) {
      const title = type === 'friend_request' ? i18n.t('notifications.friendRequest') : (content.title as string) || type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      get().addToast({ type, title, body: (content.body as string) || (content.message as string), data: content });
    }

    // A reconnect can deliver many events together; refresh each domain once.
    if (type.startsWith('saved_challenge_')) { challengesRefreshQueued = true; scheduleRefresh(); }
    if (isTournamentNotificationType(type)) { tournamentRefreshQueued = true; scheduleRefresh(); }

    // Handle specific notification types that need special action
    if (fresh && type === 'tournament_ready_check') {
      const tournamentId = content.tournamentId as string | undefined;
      const matchId = content.matchId as string | undefined;
      const opponentName = (content.opponentName as string) || 'Opponent';
      const opponentReady = content.opponentReady === true;
      const cancelled = content.cancelled === true;
      const nakamaMatchId = typeof content.nakamaMatchId === 'string' ? content.nakamaMatchId : null;
      const tournamentStore = useTournamentStore.getState();

      if (tournamentId && matchId) {
        if (cancelled) {
          const existing = tournamentStore.readyCheck;
          if (existing && existing.matchId === matchId) {
            tournamentStore.handleOpponentCancelled(matchId);
          }
          return;
        }
        const existing = tournamentStore.readyCheck;
        if (!existing && !['idle', 'selecting'].includes(useGameStore.getState().phase)) return;
        if (!existing || existing.matchId !== matchId) {
          tournamentStore.initiateReadyCheck(tournamentId, matchId, opponentName, 'notification');
        }
        if (opponentReady) {
          tournamentStore.handleOpponentReady(nakamaMatchId, matchId);
        }
      }
    }
  },

  subscribeToNotifications: () => {
    const currentEpoch = epoch;
    let active = true;
    nakama.setSocialEventCallbacks({
      onNotification: (notification) => {
        if (active && currentEpoch === epoch) get().handleIncomingNotification(notification);
      },
    });
    const unsubscribeConnection = nakama.onConnectionStateChange(state => {
      if (active && currentEpoch === epoch && state === 'connected') scheduleRefresh();
    });
    return () => { active = false; unsubscribeConnection(); };
  },

  reset: () => {
    epoch++;
    requestVersion++;
    refreshQueued = false;
    tournamentRefreshQueued = false;
    challengesRefreshQueued = false;
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = null;
    seenEvents.clear();
    toastTimers.forEach(timer => clearTimeout(timer)); toastTimers.clear();
    set({ notifications: [], unreadCount: 0, unreadOnly: false, nextCursor: null, pageIndex: 0, pageCursors: [null], latestAvailable: false,
      isLoading: false, isLoadingMore: false, pendingRead: null,
      error: null, failedAction: null, toasts: [] });
  },
};
});
