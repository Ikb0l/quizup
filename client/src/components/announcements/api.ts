import nakama from '../../shared/lib/nakama';
import type { AnnouncementAction, PlayerAnnouncement } from '../../../../lib/announcements';
export function readAnnouncements(view: 'home' | 'activity' | 'detail', id?: string, offset = 0, cursor?: string | null) {
  return nakama.rpc<{ items: PlayerAnnouncement[]; hasMore: boolean; nextCursor?: string | null }>('announcements_read', { view, id, offset, cursor });
}
export function interactAnnouncement(id: string, operation: 'view' | 'popup' | 'dismiss' | 'click', actionIndex?: number) {
  return nakama.rpc<{ ok: boolean; claimed?: boolean; action?: AnnouncementAction }>('announcements_interact', { id, operation, actionIndex });
}
export function refreshAnnouncementItems(ids: string[]) {
  return nakama.rpc<{ items: PlayerAnnouncement[] }>('announcements_read', { view: 'activity_refresh', ids });
}
