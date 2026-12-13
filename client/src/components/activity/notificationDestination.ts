import type { Notification } from '../../stores/notificationStore';
import type { ChallengeNotification } from '../../shared/lib/nakama';

export type NotificationDestination =
  | { kind: 'tournament'; id: string; tab?: 'schedule' }
  | { kind: 'player' | 'topic' | 'challenge' | 'message'; id: string }
  | { kind: 'match'; id?: string }
  | { kind: 'season'; id?: string; tab?: 'championship' }
  | { kind: 'announcement'; id?: string }
  | { kind: 'liveChallenge'; challenge: ChallengeNotification }
  | { kind: 'progression'; id?: string }
  | { kind: 'community'; id: string; commentId?: string }
  | { kind: 'people'; tab?: 'friends' | 'requests' }
  | { kind: 'rankings' | 'profile' | 'play' };
const uuid = (value: unknown): value is string => typeof value === 'string'
  && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const topic = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(value);
export const isMatchReviewId = (value: unknown): value is string => typeof value === 'string'
  && /^(?:saved-challenge:)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(?:\.[a-z0-9_-]{1,128})?$/i.test(value);

function internalDestination(value: unknown): NotificationDestination | null {
  if (typeof value !== 'string' || !/^#?\/(?!\/)/.test(value) || [...value].some(char => char === '\\' || char.charCodeAt(0) < 32)) return null;
  try {
    const url = new URL(value.replace(/^#/, ''), 'https://app.local');
    if (url.origin !== 'https://app.local') return null;
    const parts = url.pathname.replace(/\/$/, '').split('/').slice(1).map(decodeURIComponent);
    const [page, id, extra] = parts;
    if (!extra && uuid(id)) {
      if (['tournament', 'tournaments'].includes(page)) return { kind: 'tournament', id, ...(url.searchParams.get('tab') === 'schedule' ? { tab: 'schedule' as const } : {}) };
      if (['challenge', 'challenges'].includes(page)) return { kind: 'challenge', id };
      if (page === 'players') return { kind: 'player', id };
      if (page === 'messages') return { kind: 'message', id };
      if (page === 'season') return { kind: 'season', id, ...(url.searchParams.get('tab') === 'championship' ? { tab: 'championship' as const } : {}) };
      if (page === 'announcements') return { kind: 'announcement', id };
    }
    if (page === 'topics' && topic(id) && !extra) return { kind: 'topic', id };
    if (['activity', 'community'].includes(page) && id === 'posts' && uuid(extra) && parts.length === 3) {
      const commentId = url.searchParams.get('comment');
      return { kind: 'community', id: extra, ...(uuid(commentId) ? { commentId } : {}) };
    }
    if (page === 'progression' && id === 'receipts' && uuid(extra) && parts.length === 3) return { kind: 'progression', id: extra };
    if (page === 'profile' && id === 'matches' && isMatchReviewId(extra) && parts.length === 3) return { kind: 'match', id: extra };
    if (id) return null;
    if (page === 'announcements') return { kind: 'announcement' };
    if (page === 'people' || page === 'friends') return { kind: 'people', ...(url.searchParams.get('tab') === 'requests' ? { tab: 'requests' as const } : {}) };
    if (page === 'profile' && url.searchParams.get('tab') === 'history') return { kind: 'match' };
    if (page === 'rankings' || page === 'season' || page === 'profile' || page === 'progression') return { kind: page };
    if (page === 'play' || page === 'home') return { kind: 'play' };
  } catch { /* Malformed links remain informational; never execute external URLs. */ }
  return null;
}

// Use a fixed set of translation keys for both current and legacy inbox rows.
export function championshipNotificationTemplate(notification: Pick<Notification, 'type' | 'data'>): string | null {
  const data = notification.data;
  const type = notification.type === 'system' ? data?.type : notification.type;
  switch (type) {
    case 'season_championship_invitation':
      switch (data?.titleKey) {
        case 'championship.promotionNotificationTitle': return 'championship.promotionNotification';
        case 'championship.online.invitationNotificationTitle': return 'championship.online.invitationNotification';
        case 'championship.online.promotionNotificationTitle': return 'championship.online.promotionNotification';
        default: return 'championship.invitationNotification';
      }
    case 'season_championship_reminder': return 'championship.reminderNotification';
    case 'season_championship_ready': return 'championship.online.readyNotification';
    case 'season_championship_results': return 'championship.online.resultsNotification';
    case 'season_championship_cancelled': return 'championship.online.cancelledNotification';
  }
  if (notification.type === 'system' && data?.championshipId) {
    switch (data.titleKey) {
      case 'championship.online.readyNotificationTitle': return 'championship.online.readyNotification';
      case 'championship.online.resultsNotificationTitle': return 'championship.online.resultsNotification';
      case 'championship.online.cancelledNotificationTitle': return 'championship.online.cancelledNotification';
    }
  }
  return null;
}

export function notificationDestination(notification: Pick<Notification, 'type' | 'data' | 'actionUrl'>): NotificationDestination | null {
  const data = notification.data || {};
  const linked = internalDestination(notification.actionUrl) || internalDestination(data.actionUrl);
  if (notification.type === 'announcement' && uuid(data.announcementId)) return { kind: 'announcement', id: data.announcementId };
  const championship = championshipNotificationTemplate(notification);
  if (championship === 'championship.online.readyNotification' && uuid(data.tournamentId)) return { kind: 'tournament', id: data.tournamentId };
  if (championship && uuid(data.seasonId)) return { kind: 'season', id: data.seasonId, tab: 'championship' };
  if (notification.type.startsWith('saved_challenge')) return uuid(data.challengeId) ? { kind: 'challenge', id: data.challengeId } : linked;
  if (notification.type === 'community' || notification.type.startsWith('community_')) return uuid(data.postId)
    ? { kind: 'community', id: data.postId, ...(uuid(data.commentId) ? { commentId: data.commentId } : {}) } : linked;
  if (notification.type === 'progression_reward') return uuid(data.sourceId) ? { kind: 'progression', id: data.sourceId } : linked || { kind: 'progression' };
  if (uuid(data.tournamentId)) return { kind: 'tournament', id: data.tournamentId, ...(data.operationsKind || linked?.kind === 'tournament' && linked.tab === 'schedule' ? { tab: 'schedule' as const } : {}) };
  if (notification.type === 'friend_request') return { kind: 'people', tab: 'requests' };
  if (notification.type === 'friend_challenge' && uuid(data.challengeId) && uuid(data.fromUserId) && Number(data.expiresAt) > Date.now()) {
    return { kind: 'liveChallenge', challenge: { challengeId: data.challengeId, fromUserId: data.fromUserId,
      fromUsername: String(data.fromUsername || ''), fromDisplayName: String(data.fromDisplayName || data.fromUsername || ''),
      ...(typeof data.fromAvatarUrl === 'string' ? { fromAvatarUrl: data.fromAvatarUrl } : {}),
      ...(topic(data.category) ? { category: data.category } : {}), expiresAt: Number(data.expiresAt) } };
  }
  if (linked) return linked;
  if (notification.type === 'category_new' && topic(data.categoryKey || data.categoryId)) return { kind: 'topic', id: String(data.categoryKey || data.categoryId) };
  if (notification.type === 'direct_message' && uuid(data.peerId)) return { kind: 'message', id: data.peerId };
  if (notification.type.startsWith('friend_')) {
    const playerId = data.fromUserId || data.userId || data.friendId;
    return uuid(playerId) ? { kind: 'player', id: playerId } : { kind: 'people' };
  }
  if (notification.type.startsWith('season_')) return { kind: 'season', ...(uuid(data.seasonId) ? { id: data.seasonId } : {}) };
  if (notification.type === 'rank_up' || notification.type === 'rank_down') return { kind: 'rankings' };
  if (notification.type === 'match_result') return { kind: 'match', ...(isMatchReviewId(data.matchId) ? { id: data.matchId } : {}) };
  if (notification.type === 'online_threshold' || notification.type === 'streak_reminder') return { kind: 'play' };
  return null;
}
