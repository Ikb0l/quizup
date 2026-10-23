import adminNakama from '../../lib/nakama';
import type { AdminAnnouncement, AnnouncementDocument } from '../../../../lib/announcements';

export interface AnnouncementOption { id: string; name: string; status?: string; state?: string }
export interface AnnouncementOptions { tournaments: AnnouncementOption[]; seasons: AnnouncementOption[]; topics: AnnouncementOption[] }
export interface AnnouncementUser { id: string; username: string; displayName: string }
export interface AnnouncementRevision { revision: number; operation: string; content: AnnouncementDocument; createdAt: string }
export function listAnnouncements(offset = 0) { return adminNakama.rpc<{ items: AdminAnnouncement[]; hasMore: boolean }>('admin_announcements_read', { view: 'list', offset }); }
export function readAdminAnnouncement(id: string) { return adminNakama.rpc<{ items: AdminAnnouncement[] }>('admin_announcements_read', { view: 'detail', id }); }
export function announcementOptions() { return adminNakama.rpc<AnnouncementOptions>('admin_announcements_read', { view: 'options' }); }
export function searchAnnouncementUsers(search: string) { return adminNakama.rpc<{ users: AnnouncementUser[] }>('admin_announcements_read', { view: 'users', search }); }
export function readAnnouncementUsers(ids: string[]) { return adminNakama.rpc<{ users: AnnouncementUser[] }>('admin_announcements_read', { view: 'users', ids }); }
export function announcementHistory(id: string) { return adminNakama.rpc<{ revisions: AnnouncementRevision[] }>('admin_announcements_read', { view: 'history', id }); }
export function saveAnnouncement(input: { id: string; requestId: string; expectedRevision: number; operation: 'save' | 'publish' | 'withdraw'; document: AnnouncementDocument }) {
  return adminNakama.rpc<{ id: string; revision: number; publishedRevision: number | null; withdrawn: boolean }>('admin_announcements_write', input);
}
let mediaOwner: string | undefined;
const mediaCache = new Map<string, { dataUrl: string; expiresAt: number }>();
const mediaRequests = new Map<string, Promise<{ dataUrl: string }>>();
export function readAnnouncementImage(id: string): Promise<{ dataUrl: string }> {
  const owner = adminNakama.getSession()?.user_id;
  if (mediaOwner !== owner) { mediaOwner = owner; mediaCache.clear(); mediaRequests.clear(); }
  const hit = mediaCache.get(id);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit);
  const inFlight = mediaRequests.get(id);
  if (inFlight) return inFlight;
  const request = adminNakama.rpc<{ dataUrl: string }>('announcement_media', { operation: 'admin_read', id }).then(result => {
    if (adminNakama.getSession()?.user_id !== owner || mediaOwner !== owner) throw new Error('Account changed');
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl) || result.dataUrl.length > 131100) throw new Error('Invalid image');
    mediaCache.set(id, { ...result, expiresAt: Date.now() + 60000 });
    while (mediaCache.size > 24) mediaCache.delete(mediaCache.keys().next().value!);
    return result;
  }).finally(() => { if (mediaRequests.get(id) === request) mediaRequests.delete(id); });
  mediaRequests.set(id, request);
  return request;
}
export function uploadAnnouncementImage(dataUrl: string) { return adminNakama.rpc<{ image: { id: string; width: number; height: number } }>('announcement_media', { operation: 'upload', dataUrl }); }
