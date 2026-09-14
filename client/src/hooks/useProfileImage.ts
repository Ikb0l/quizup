import { useEffect, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import nakama from '../shared/lib/nakama';

const mediaPattern = /^profile-media:([0-9a-f-]{36}):(avatar|cover):([0-9a-f-]{36})$/;
type Entry = { url?: string; bytes: number; usedAt: number; promise: Promise<string | undefined> };
const entries = new Map<string, Entry>();
let cacheGeneration = 0;
let active = 0;
const queue: (() => void)[] = [];

function runNext() { while (active < 4 && queue.length) { active++; queue.shift()!(); } }
export function clearProfileImageCache() {
  cacheGeneration++;
  for (const entry of entries.values()) if (entry.url) URL.revokeObjectURL(entry.url);
  entries.clear();
}
useAuthStore.subscribe((state, previous) => { if (state.user?.userId !== previous.user?.userId || (previous.isAuthenticated && !state.isAuthenticated)) clearProfileImageCache(); });

function load(ref: string, viewer: string) {
  const key = viewer + ':' + ref;
  const prior = entries.get(key);
  if (prior) { prior.usedAt = Date.now(); return prior.promise; }
  const generation = cacheGeneration;
  const entry: Entry = { bytes: 0, usedAt: Date.now(), promise: Promise.resolve(undefined) };
  entry.promise = new Promise(resolve => {
    queue.push(() => {
      if (generation !== cacheGeneration || useAuthStore.getState().user?.userId !== viewer) { active--; resolve(undefined); runNext(); return; }
      void nakama.rpc<{ ref: string; dataUrl: string; width: number; height: number }>('get_profile_media', { ref }, 12000).then(result => {
        if (generation !== cacheGeneration || useAuthStore.getState().user?.userId !== viewer) return undefined;
        if (result.ref !== ref || typeof result.dataUrl !== 'string' || result.dataUrl.length > 131100 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl)) throw new Error('Invalid profile image');
        const raw = atob(result.dataUrl.slice(23));
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        entry.url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        entry.bytes = bytes.length;
        // Limit retained media; revoked URLs already decoded by mounted images remain visible.
        let total = [...entries.values()].reduce((sum, item) => sum + item.bytes, 0);
        for (const [oldKey, old] of [...entries.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
          if (entries.size <= 64 && total <= 4 * 1024 * 1024) break;
          if (oldKey === key || !old.url) continue;
          URL.revokeObjectURL(old.url); entries.delete(oldKey); total -= old.bytes;
        }
        return entry.url;
      }).catch(() => { if (entries.get(key) === entry) entries.delete(key); return undefined; }).then(resolve).finally(() => { active--; runNext(); });
    });
    runNext();
  });
  entries.set(key, entry);
  return entry.promise;
}

/** Short profile-media references never reach an img element as a network URL. */
export function useProfileImage(source?: string | null): { src: string | undefined; loading: boolean; error: boolean } {
  const viewer = useAuthStore(state => state.user?.userId);
  const ref = source && mediaPattern.test(source) ? source : null;
  const key = ref && viewer ? viewer + ':' + ref : '';
  const [result, setResult] = useState<{ key: string; src?: string; done: boolean }>({ key: '', done: false });
  useEffect(() => {
    if (!ref || !viewer) return;
    let cancelled = false;
    void load(ref, viewer).then(src => { if (!cancelled) setResult({ key, src, done: true }); });
    return () => { cancelled = true; };
  }, [ref, viewer, key]);
  if (!ref) return { src: source || undefined, loading: false, error: false };
  if (!viewer || result.key !== key) return { src: undefined, loading: !!viewer, error: !viewer };
  return { src: result.src, loading: !result.done, error: result.done && !result.src };
}
