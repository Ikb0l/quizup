import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useCommunityStore } from '../stores/communityStore';
import nakama from '../shared/lib/nakama';

type Entry = { promise: Promise<string | undefined>; url?: string; used: number; created: number };
const cache = new Map<string, Entry>();
let generation = 0;
const revisions = new Map<string, number>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const versionOf = (key: string) => `${generation}:${revisions.get(key) || 0}`;
let active = 0;
const queue: (() => void)[] = [];
const drain = () => { while (active < 3 && queue.length) { active++; queue.shift()!(); } };
export function clearCommunityImageCache() {
  generation++;
  for (const entry of cache.values()) if (entry.url) URL.revokeObjectURL(entry.url);
  cache.clear();
  revisions.clear();
  listeners.forEach(listener => listener());
}
function revokeImages(ids: string[]) {
  const owner = useAuthStore.getState().user?.userId;
  for (const id of ids) {
    const key = owner + ':' + id, entry = cache.get(key);
    if (entry?.url) URL.revokeObjectURL(entry.url);
    cache.delete(key); revisions.set(key, (revisions.get(key) || 0) + 1);
  }
  listeners.forEach(listener => listener());
}
useAuthStore.subscribe((next, previous) => { if (next.user?.userId !== previous.user?.userId || !next.isAuthenticated) clearCommunityImageCache(); });
function imageIds(data: unknown): Set<string> {
  const payload = data as { post?: { images?: { id: string }[] }; items?: { images?: { id: string }[] }[]; pinned?: { images?: { id: string }[] }[] } | undefined;
  return new Set([...(payload?.post?.images || []), ...(payload?.items || []).flatMap(item => item.images || []), ...(payload?.pinned || []).flatMap(item => item.images || [])].map(image => image.id));
}
useCommunityStore.subscribe((next, previous) => {
  if (next.version !== previous.version && !Object.keys(next.entries).length) { clearCommunityImageCache(); return; }
  // A canonical refresh may remove a photo before the cached bytes expire.
  for (const [key, entry] of Object.entries(next.entries)) {
    const prior = previous.entries[key];
    if (!prior?.data || entry.stale || entry.loading || entry.data === prior.data) continue;
    const visible = imageIds(entry.data);
    const removed = [...imageIds(prior.data)].filter(id => !visible.has(id));
    if (removed.length) revokeImages(removed);
  }
});
function load(id: string, owner: string) {
  const key = owner + ':' + id;
  const found = cache.get(key);
  if (found && Date.now() - found.created < 60000) { found.used = Date.now(); return found.promise; }
  if (found) { if (found.url) URL.revokeObjectURL(found.url); cache.delete(key); }
  const epoch = versionOf(key);
  const entry: Entry = { promise: Promise.resolve(undefined), used: Date.now(), created: Date.now() };
  entry.promise = new Promise(resolve => {
    queue.push(() => {
      if (epoch !== versionOf(key) || (owner !== useAuthStore.getState().user?.userId || !useAuthStore.getState().isAuthenticated)) { active--; resolve(undefined); drain(); return; }
      void nakama.readCommunityImage(id).then(result => {
        if (epoch !== versionOf(key) || (owner !== useAuthStore.getState().user?.userId || !useAuthStore.getState().isAuthenticated)) return undefined;
        if (typeof result.dataUrl !== 'string' || result.dataUrl.length > 262167 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl)) throw new Error('Invalid image');
        const raw = atob(result.dataUrl.slice(23)); const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        entry.url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        // At most 32 JPEGs, each bounded to 192 KiB by the service.
        for (const [oldKey, old] of [...cache].sort((a, b) => a[1].used - b[1].used)) {
          if (cache.size <= 32) break;
          if (oldKey === key || !old.url) continue;
          URL.revokeObjectURL(old.url); cache.delete(oldKey);
        }
        return entry.url;
      }).catch(() => { if (cache.get(key) === entry) cache.delete(key); return undefined; }).then(resolve).finally(() => { active--; drain(); });
    }); drain();
  });
  cache.set(key, entry); return entry.promise;
}
export function useCommunityImage(id: string, enabled = true) {
  const owner = useAuthStore(state => state.isAuthenticated ? state.user?.userId : undefined);
  const version = useCommunityStore(state => state.version);
  const mediaVersion = useSyncExternalStore(subscribe, () => versionOf(owner + ':' + id));
  const [attempt, retry] = useState(0);
  // A scheduled renewal retains the decoded image until its replacement arrives.
  // Permission revocations change mediaVersion and still remove it immediately.
  const key = `${owner}:${id}:${mediaVersion}`;
  const [result, setResult] = useState<{ key: string; src?: string }>({ key: '' });
  useEffect(() => {
    if (!owner || !enabled) return;
    let cancelled = false;
    const timer = window.setInterval(() => retry(value => value + 1), 60000);
    void load(id, owner).then(src => { if (!cancelled) setResult({ key, src }); });
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [owner, id, key, enabled, version, attempt]);
  return { src: result.key === key ? result.src : undefined, error: enabled && result.key === key && !result.src, retry: () => { const cached = cache.get(owner + ':' + id); if (cached?.url) URL.revokeObjectURL(cached.url); cache.delete(owner + ':' + id); retry(value => value + 1); } };
}
