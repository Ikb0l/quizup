import nakama from '../../shared/lib/nakama';
import type { AnnouncementAction, PlayerAnnouncement } from '../../../../lib/announcements';

type AnnouncementPage = { items: PlayerAnnouncement[]; hasMore: boolean; nextCursor: string | null };

function announcementPage(value: unknown): AnnouncementPage {
  if (!value || typeof value !== 'object') throw new Error('Invalid announcement response');
  const page = value as { items?: unknown; hasMore?: unknown; nextCursor?: unknown };
  if (!Array.isArray(page.items)) throw new Error('Invalid announcement response');
  return {
    items: page.items as PlayerAnnouncement[],
    hasMore: page.hasMore === true,
    nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null,
  };
}

export async function readAnnouncements(view: 'home' | 'activity' | 'detail', id?: string, offset = 0, cursor?: string | null) {
  return announcementPage(await nakama.rpc<unknown>('announcements_read', { view, id, offset, cursor }));
}
export function interactAnnouncement(id: string, operation: 'view' | 'popup' | 'dismiss' | 'click', actionIndex?: number) {
  return nakama.rpc<{ ok: boolean; claimed?: boolean; action?: AnnouncementAction }>('announcements_interact', { id, operation, actionIndex });
}
export async function refreshAnnouncementItems(ids: string[]) {
  const page = announcementPage(await nakama.rpc<unknown>('announcements_read', { view: 'activity_refresh', ids }));
  return { items: page.items };
}
