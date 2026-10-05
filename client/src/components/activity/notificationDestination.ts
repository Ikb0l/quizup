import type { Notification } from '../../stores/notificationStore';

export type NotificationDestination =
  | { kind: 'tournament' | 'player' | 'topic' | 'challenge'; id: string }
  | { kind: 'progression'; id?: string }
  | { kind: 'community'; id: string; commentId?: string }
  | { kind: 'people' | 'rankings' | 'season' | 'profile' };
const uuid = (value: unknown): value is string => typeof value === 'string'
  && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export function notificationDestination(notification: Notification): NotificationDestination | null {
  const data = notification.data || {};
  if (notification.type.startsWith('saved_challenge')) return uuid(data.challengeId) ? { kind: 'challenge', id: data.challengeId } : null;
  const challengeId = notification.actionUrl?.match(/^(?:#)?\/challenges?\/([a-f0-9-]+)\/?$/i)?.[1];
  if (uuid(challengeId)) return { kind: 'challenge', id: challengeId };
  if ((notification.type === 'community' || notification.type.startsWith('community_'))) return uuid(data.postId) ? { kind: 'community', id: data.postId, ...(uuid(data.commentId) ? { commentId: data.commentId } : {}) } : null;
  if (notification.type === 'progression_reward') return uuid(data.sourceId) ? { kind: 'progression', id: data.sourceId } : { kind: 'progression' };
  if (uuid(data.tournamentId)) return { kind: 'tournament', id: data.tournamentId };
  // Support both current and legacy internal event links. Never execute arbitrary URLs.
  const eventId = notification.actionUrl?.match(/^(?:#)?\/tournaments?\/([a-f0-9-]+)\/?$/i)?.[1];
  if (uuid(eventId)) return { kind: 'tournament', id: eventId };
  if (notification.type === 'category_new' && typeof data.categoryKey === 'string' && data.categoryKey.trim()) {
    return { kind: 'topic', id: data.categoryKey };
  }
  if (notification.type.startsWith('friend_')) {
    if (notification.type === 'friend_request') return { kind: 'people' };
    const playerId = data.fromUserId || data.userId;
    return uuid(playerId) ? { kind: 'player', id: playerId } : { kind: 'people' };
  }
  if (notification.type.startsWith('season_')) return { kind: 'season' };
  if (notification.type === 'rank_up' || notification.type === 'rank_down') return { kind: 'rankings' };
  if (notification.type === 'match_result') return { kind: 'profile' };
  return null;
}
