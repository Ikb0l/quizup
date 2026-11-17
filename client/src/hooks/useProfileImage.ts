import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuthStore } from '../stores/authStore';
import nakama from '../shared/lib/nakama';

const mediaPattern = /^profile-media:([0-9a-f-]{36}):(avatar|cover):([0-9a-f-]{36})$/;
export type ProfileImageStatus = 'idle' | 'loading' | 'ready' | 'error';
export interface ProfileImageResult {
  src: string | undefined;
  candidateSrc?: string;
  status: ProfileImageStatus;
  loading: boolean;
  error: boolean;
}
type Entry = {
  url?: string;
  objectUrl: boolean;
  bytes: number;
  usedAt: number;
  leases: number;
  snapshot: ProfileImageResult;
  promise: Promise<string | undefined>;
};
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let cacheGeneration = 0;
let active = 0;
const queue: (() => void)[] = [];

function runNext() { while (active < 4 && queue.length) { active++; queue.shift()!(); } }
function notify() { listeners.forEach(listener => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const idle: ProfileImageResult = { src: undefined, status: 'idle', loading: false, error: false };
const unauthorized: ProfileImageResult = { src: undefined, status: 'error', loading: false, error: true };
const loading: ProfileImageResult = { src: undefined, status: 'loading', loading: true, error: false };
const failed: ProfileImageResult = { src: undefined, status: 'error', loading: false, error: true };

function releaseUrl(entry: Entry) {
  if (entry.objectUrl && entry.url) URL.revokeObjectURL(entry.url);
}
export function clearProfileImageCache() {
  cacheGeneration++;
  for (const entry of entries.values()) releaseUrl(entry);
  entries.clear();
  notify();
}
useAuthStore.subscribe((state, previous) => { if (state.user?.userId !== previous.user?.userId || (previous.isAuthenticated && !state.isAuthenticated)) clearProfileImageCache(); });

function mediaKey(source: string, viewer?: string) {
  return mediaPattern.test(source) ? (viewer ? viewer + ':' + source : '') : 'url:' + source;
}
function snapshot(key: string): ProfileImageResult {
  return key ? entries.get(key)?.snapshot || idle : idle;
}
function decodeImage(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    let settled = false;
    const timer = window.setTimeout(() => finish(new Error('Image decode timed out')), 8000);
    function finish(error?: unknown) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      image.onload = image.onerror = null;
      if (error) reject(error); else resolve();
    }
    image.onload = () => finish();
    image.onerror = () => finish(new Error('Image decode failed'));
    image.src = src;
    if (typeof image.decode === 'function') void image.decode().then(() => finish(), finish);
  });
}
function trimCache(currentKey: string) {
  let total = [...entries.values()].reduce((sum, item) => sum + item.bytes, 0);
  for (const [oldKey, old] of [...entries.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
    if (entries.size <= 64 && total <= 4 * 1024 * 1024) break;
    if (oldKey === currentKey || old.leases > 0 || !old.url) continue;
    releaseUrl(old); entries.delete(oldKey); total -= old.bytes;
  }
}

function load(source: string, viewer: string | undefined, retryError = false) {
  const privateMedia = mediaPattern.test(source);
  if (privateMedia && !viewer) return Promise.resolve(undefined);
  const key = mediaKey(source, viewer);
  const prior = entries.get(key);
  if (prior && (!retryError || prior.snapshot.status !== 'error')) {
    prior.usedAt = Date.now();
    return prior.promise;
  }
  if (prior) { releaseUrl(prior); entries.delete(key); }
  const generation = cacheGeneration;
  const entry: Entry = { objectUrl: false, bytes: 0, usedAt: Date.now(), leases: 0, snapshot: loading, promise: Promise.resolve(undefined) };
  entries.set(key, entry);
  notify();
  entry.promise = new Promise(resolve => {
    queue.push(() => {
      void (async () => {
        const owner = useAuthStore.getState().user?.userId;
        if (generation !== cacheGeneration || (privateMedia && owner !== viewer) || entries.get(key) !== entry) { resolve(undefined); return; }
        let url = source, bytes = 0, objectUrl = false;
        if (privateMedia) {
          const result = await nakama.rpc<{ ref: string; dataUrl: string; width: number; height: number }>('get_profile_media', { ref: source }, 12000);
          if (generation !== cacheGeneration || useAuthStore.getState().user?.userId !== viewer || entries.get(key) !== entry) { resolve(undefined); return; }
          if (result.ref !== source || typeof result.dataUrl !== 'string' || result.dataUrl.length > 131100 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl)) throw new Error('Invalid profile image');
          const raw = atob(result.dataUrl.slice(23));
          const data = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
          url = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
          bytes = data.length;
          objectUrl = true;
        }
        try {
          await decodeImage(url);
        } catch (error) {
          if (objectUrl) URL.revokeObjectURL(url);
          throw error;
        }
        if (generation !== cacheGeneration || (privateMedia && useAuthStore.getState().user?.userId !== viewer) || entries.get(key) !== entry) {
          if (objectUrl) URL.revokeObjectURL(url);
          resolve(undefined);
          return;
        }
        entry.url = url;
        entry.objectUrl = objectUrl;
        entry.bytes = bytes;
        entry.snapshot = { src: url, status: 'ready', loading: false, error: false };
        trimCache(key);
        notify();
        resolve(url);
      })().catch(() => {
        if (entries.get(key) === entry && generation === cacheGeneration) {
          entry.snapshot = failed;
          notify();
        }
        resolve(undefined);
      }).finally(() => { active--; runNext(); });
    });
    runNext();
  });
  return entry.promise;
}

/** Media reaches the UI only after it has been validated and decoded. */
export function useProfileImage(source?: string | null): ProfileImageResult {
  const viewer = useAuthStore(state => state.user?.userId);
  const value = source && source.length ? source : null;
  const privateMedia = !!value && mediaPattern.test(value);
  const key = value ? mediaKey(value, viewer) : '';
  const result = useSyncExternalStore(
    subscribe,
    useCallback(() => snapshot(key), [key]),
    useCallback(() => snapshot(key), [key]),
  );
  useEffect(() => {
    if (!value || (privateMedia && !viewer)) return;
    void load(value, viewer, true);
    const leased = entries.get(key);
    if (leased) leased.leases++;
    return () => { const current = entries.get(key); if (current === leased && current) current.leases = Math.max(0, current.leases - 1); };
  }, [value, viewer, key, privateMedia]);
  if (!value) return idle;
  if (privateMedia && !viewer) return unauthorized;
  return privateMedia || result.status === 'ready' || result.status === 'error' ? result : { ...result, candidateSrc: value };
}

/** Warm immutable profile media before a match handoff or another expensive transition. */
export function preloadProfileImages(sources: Array<string | null | undefined>): Promise<void> {
  const viewer = useAuthStore.getState().user?.userId;
  return Promise.all([...new Set(sources.filter((value): value is string => !!value))].map(source => load(source, viewer)))
    .then(() => undefined);
}
