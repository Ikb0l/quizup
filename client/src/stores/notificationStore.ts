// Notification Store
import { create } from 'zustand';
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
}

// Types that should show toast notifications
const TOAST_NOTIFICATION_TYPES = [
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

type FetchOptions = { append?: boolean; background?: boolean };
type FailedAction = { kind: 'fetch' | 'more' } | { kind: 'read'; id: string };
interface NotificationPage { notifications: Notification[]; unreadCount: number; nextCursor?: string | null }

function atOrPastNotification(a: Notification, b: Notification): boolean {
  return a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id <= b.id);
}

interface NotificationState {
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  isLoadingMore: boolean;
  unreadOnly: boolean;
  nextCursor: string | null;
  pendingRead: string | null;
  failedAction: FailedAction | null;
  error: string | null;

  // Toast notifications (real-time)
  toasts: ToastNotification[];

  // Actions
  fetchNotifications: (unreadOnly?: boolean, options?: FetchOptions) => Promise<void>;
  loadMore: () => Promise<void>;
  retry: () => Promise<void>;
  markAsRead: (notificationId: string | 'all') => Promise<boolean>;
  registerPushToken: (token: string, platform: string) => Promise<void>;
  addToast: (toast: Omit<ToastNotification, 'id'>) => void;
  removeToast: (id: string) => void;
  handleIncomingNotification: (notification: { id: string; type: string; content: Record<string, unknown> }) => void;
  subscribeToNotifications: () => () => void;
  reset: () => void;
}

export const useNotificationStore = create<NotificationState>((set, get) => {
  let epoch = 0;
  let requestVersion = 0;
  let refreshQueued = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const seenEvents = new Set<string>();
  const scheduleRefresh = () => {
    if (refreshTimer !== null) return;
    const currentEpoch = epoch;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (currentEpoch === epoch) void get().fetchNotifications(get().unreadOnly, { background: true });
    }, 100);
  };
  return {
  notifications: [],
  unreadCount: 0,
  isLoading: false,
  isLoadingMore: false,
  unreadOnly: false,
  nextCursor: null,
  pendingRead: null,
  failedAction: null,
  error: null,
  toasts: [],

  fetchNotifications: async (unreadOnly = get().unreadOnly, options = {}) => {
    const previous = get();
    const changedFilter = previous.unreadOnly !== unreadOnly;
    const append = options.append === true;
    const background = options.background === true && !changedFilter;
    if (append && (previous.isLoading || previous.isLoadingMore || !previous.nextCursor || changedFilter)) return;
    if (previous.pendingRead || (background && (previous.isLoading || previous.isLoadingMore))) {
      refreshQueued = true;
      if (changedFilter) set({ unreadOnly, notifications: [], nextCursor: null });
      return;
    }
    const currentEpoch = epoch;
    const version = ++requestVersion;
    const cursor = append ? previous.nextCursor : null;
    set({
      unreadOnly, isLoading: !append, isLoadingMore: append,
      ...(changedFilter ? { notifications: [], nextCursor: null } : {}),
      ...(previous.failedAction?.kind === 'read' ? {} : { error: null, failedAction: null }),
    });
    try {
      const data = await nakama.rpc<NotificationPage>('get_notifications', {
        unreadOnly, limit: 30, ...(cursor ? { cursor } : {}),
      });
      if (epoch !== currentEpoch || version !== requestVersion) return;
      const loaded = get().notifications;
      let incoming = data.notifications || [];
      let nextCursor = data.nextCursor || null;
      if (background && !unreadOnly && loaded.length) {
        // A head refresh must reach the old tail before it may retain the old
        // history cursor. Otherwise a burst larger than one page creates a
        // permanent gap between the refreshed head and loaded history.
        const oldTail = loaded[loaded.length - 1];
        let pages = 1;
        while (nextCursor && incoming.length && !atOrPastNotification(incoming[incoming.length - 1], oldTail) && pages < 50) {
          const page = await nakama.rpc<NotificationPage>('get_notifications', { unreadOnly, limit: 30, cursor: nextCursor });
          if (epoch !== currentEpoch || version !== requestVersion) return;
          incoming = [...incoming, ...(page.notifications || [])];
          nextCursor = page.nextCursor || null;
          pages++;
        }
      }
      let notifications: Notification[];
      if (append) {
        const incomingById = new Map(incoming.map(item => [item.id, item]));
        const existingIds = new Set(loaded.map(item => item.id));
        notifications = [...loaded.map(item => incomingById.get(item.id) || item), ...incoming.filter(item => !existingIds.has(item.id))];
      } else notifications = incoming;
      set({
        notifications: unreadOnly ? notifications.filter(item => !item.isRead) : notifications,
        unreadCount: data.unreadCount,
        nextCursor,
        isLoading: false, isLoadingMore: false,
      });
    } catch (error) {
      if (epoch !== currentEpoch || version !== requestVersion) return;
      console.error('Error fetching notifications:', error);
      set({ error: 'Failed to load notifications', failedAction: { kind: append ? 'more' : 'fetch' }, isLoading: false, isLoadingMore: false });
    } finally {
      if (epoch === currentEpoch && version === requestVersion && refreshQueued) {
        refreshQueued = false;
        scheduleRefresh();
      }
    }
  },

  loadMore: async () => { await get().fetchNotifications(get().unreadOnly, { append: true }); },

  retry: async () => {
    const action = get().failedAction;
    if (action?.kind === 'read') await get().markAsRead(action.id);
    else if (action?.kind === 'more') await get().loadMore();
    else await get().fetchNotifications();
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
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const newToast: ToastNotification = {
      ...toast,
      id,
      icon: toast.icon || TOAST_ICONS[toast.type] || String.fromCodePoint(0x1F4EC),
      duration: toast.duration || 5000,
    };

    set({ toasts: [...get().toasts, newToast] });

    // Auto-remove after duration
    setTimeout(() => {
      get().removeToast(id);
    }, newToast.duration);
  },

  removeToast: (id: string) => {
    set({ toasts: get().toasts.filter(t => t.id !== id) });
  },

  handleIncomingNotification: (notification) => {
    const { type, content } = notification;
    // The realtime transport id is different from notifications.id in PostgreSQL.
    // Refresh the authoritative inbox instead of inventing rows or unread counts.
    if (shouldCountUnread(type, content)) scheduleRefresh();
    const duplicate = seenEvents.has(notification.id);
    seenEvents.add(notification.id);
    if (seenEvents.size > 200) seenEvents.delete(seenEvents.values().next().value!);

    // Show toast for important notification types
    if (!duplicate && TOAST_NOTIFICATION_TYPES.includes(type)) {
      const title = (content.title as string) || type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      const body = (content.body as string) || (content.message as string);

      get().addToast({
        type,
        title,
        body,
        ...(type.startsWith('saved_challenge_') ? { data: content } : {}),
      });
    }

    // Keep tournament screens in sync with real-time tournament events.
    if (type.startsWith('saved_challenge_')) void useSavedChallengeStore.getState().fetchList({ background: true });
    if (isTournamentNotificationType(type)) {
      const tournamentStore = useTournamentStore.getState();
      void tournamentStore.fetchTournaments(tournamentStore.lastStatusFilter || undefined, { background: true });
      void tournamentStore.fetchMyTournaments({ background: true });
      void tournamentStore.fetchCurrentTournamentAction({ background: true });
      void tournamentStore.fetchSpectatorMatches({ background: true });
    }

    // Handle specific notification types that need special action
    if (type === 'tournament_ready_check') {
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
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = null;
    seenEvents.clear();
    set({ notifications: [], unreadCount: 0, unreadOnly: false, nextCursor: null,
      isLoading: false, isLoadingMore: false, pendingRead: null,
      error: null, failedAction: null, toasts: [] });
  },
};
});
