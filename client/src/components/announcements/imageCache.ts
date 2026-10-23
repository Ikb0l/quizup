import nakama from '../../shared/lib/nakama';
import { useAuthStore } from '../../stores/authStore';
let owner: string | undefined;
const cache = new Map<string, { dataUrl: string; expiresAt: number }>();
const pending = new Map<string, Promise<string>>();
/** Immutable pixels, bounded memory, shared thumbnail/detail requests. */
export function loadAnnouncementImage(id: string): Promise<string> {
  const userId = useAuthStore.getState().user?.userId;
  if (owner !== userId) { owner = userId; cache.clear(); pending.clear(); }
  if (!userId) return Promise.reject(new Error('Authentication required'));
  const hit = cache.get(id);
  if (hit && hit.expiresAt > Date.now()) { cache.delete(id); cache.set(id, hit); return Promise.resolve(hit.dataUrl); }
  const inFlight = pending.get(id);
  if (inFlight) return inFlight;
  const request = nakama.rpc<{ dataUrl: string }>('announcement_media', { operation: 'read', id }).then(result => {
    if (useAuthStore.getState().user?.userId !== userId || owner !== userId) throw new Error('Account changed');
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl) || result.dataUrl.length > 131100) throw new Error('Invalid image');
    cache.set(id, { dataUrl: result.dataUrl, expiresAt: Date.now() + 60000 });
    while (cache.size > 24) cache.delete(cache.keys().next().value!);
    return result.dataUrl;
  }).finally(() => { if (pending.get(id) === request) pending.delete(id); });
  pending.set(id, request);
  return request;
}
