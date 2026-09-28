import nakama from './nakama';

export type ArtworkPriority = 'high' | 'auto' | 'low';
export interface ArtworkSource { id?: string | null; url?: string }
interface Entry {
  source: ArtworkSource;
  priority: number;
  started: boolean;
  src?: string;
  promise: Promise<string>;
  resolve: (src: string) => void;
  reject: (reason: unknown) => void;
}

// Only immutable, public topic covers go here; private community media has its
// own account-scoped cache. Completed covers are bounded to 64 in each cache;
// pending requests stay deduplicated until they settle.
const LIMIT = 64;
const entries = new Map<string, Entry>();
const queue: Entry[] = [];
let active = 0;
let background = 0;
let diskWrites = Promise.resolve();
const rank = { high: 2, auto: 1, low: 0 };

export function artworkKey(source: ArtworkSource): string {
  return source.id ? `id:${source.id}` : source.url ? `url:${source.url}` : '';
}

export function peekCategoryArtwork(source: ArtworkSource): string | undefined {
  return entries.get(artworkKey(source))?.src;
}

function trimMemory() {
  // Never discard pending work: doing so would allow duplicate RPCs.
  for (const [key, entry] of entries) {
    if (entries.size <= LIMIT) break;
    if (entry.src) entries.delete(key);
  }
}

async function diskCache(): Promise<Cache | undefined> {
  try { return await globalThis.caches?.open('bk-topic-artwork-v1'); }
  catch { return undefined; } // Restricted storage must not prevent artwork.
}
function diskKey(id: string): string { return `/__topic-artwork/v1/${encodeURIComponent(id)}`; }
function validate(src: unknown): asserts src is string {
  if (typeof src !== 'string' || src.length > 131100 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) {
    throw new Error('Invalid topic artwork');
  }
}

function decode(src: string, priority: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timeout = setTimeout(() => finish(new Error('Topic artwork timed out')), 8000);
    function finish(error?: unknown) {
      clearTimeout(timeout);
      image.onload = image.onerror = null;
      if (error) reject(error); else resolve();
    }
    image.fetchPriority = priority === 2 ? 'high' : priority === 0 ? 'low' : 'auto';
    image.onerror = () => finish(new Error('Topic artwork decode failed'));
    if (typeof image.decode === 'function') {
      image.src = src;
      void image.decode().then(() => finish(), finish);
    } else {
      image.onload = () => finish();
      image.src = src;
    }
  });
}

function persist(cache: Cache | undefined, id: string, src: string) {
  if (!cache) return;
  // Serialize writes and trimming so concurrent completions cannot grow storage.
  diskWrites = diskWrites.then(async () => {
    await cache.put(diskKey(id), new Response(src, { headers: { 'Content-Type': 'text/plain' } }));
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - LIMIT))) await cache.delete(key);
  }).catch(() => { /* Quota/private mode: keep the already decoded memory copy. */ });
}

async function read(entry: Entry): Promise<string> {
  const { id, url } = entry.source;
  if (!id) {
    if (!url) throw new Error('Missing topic artwork');
    await decode(url, entry.priority);
    return url;
  }
  const cache = await diskCache();
  try {
    const stored = await cache?.match(diskKey(id));
    if (stored) {
      const src = await stored.text();
      validate(src);
      await decode(src, entry.priority);
      return src;
    }
  } catch {
    // Invalid/evicted browser data gets one fresh read, not a permanent fallback.
    try { await cache?.delete(diskKey(id)); } catch { /* Storage unavailable. */ }
  }
  const result = await nakama.rpc<{ dataUrl: string }>('category_image', { operation: 'read', id });
  validate(result.dataUrl);
  await decode(result.dataUrl, entry.priority);
  persist(cache, id, result.dataUrl);
  return result.dataUrl;
}

function drain() {
  queue.sort((a, b) => b.priority - a.priority);
  while (active < 4 && queue.length) {
    // Prewarming and decoration leave two slots for visible, useful content.
    if (queue[0].priority === 0 && background >= 2) break;
    const entry = queue.shift()!;
    const isBackground = entry.priority === 0;
    entry.started = true;
    active++;
    if (isBackground) background++;
    void read(entry).then(src => {
      entry.src = src;
      entry.resolve(src);
      trimMemory();
    }, error => {
      entries.delete(artworkKey(entry.source));
      entry.reject(error);
    }).finally(() => {
      active--;
      if (isBackground) background--;
      drain();
    });
  }
}

export function loadCategoryArtwork(source: ArtworkSource, priority: ArtworkPriority = 'auto'): Promise<string> {
  const key = artworkKey(source);
  const existing = entries.get(key);
  if (existing) {
    entries.delete(key);
    entries.set(key, existing);
    existing.priority = Math.max(existing.priority, rank[priority]);
    if (!existing.started) drain();
    return existing.promise;
  }
  let resolve!: Entry['resolve'];
  let reject!: Entry['reject'];
  const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
  const entry: Entry = { source, priority: rank[priority], started: false, promise, resolve, reject };
  entries.set(key, entry);
  queue.push(entry);
  drain();
  return promise;
}

export function warmCategoryArtwork(sources: ArtworkSource[]): void {
  for (const source of sources.slice(0, 6)) {
    if (artworkKey(source)) void loadCategoryArtwork(source, 'low').catch(() => { /* Retry when visible. */ });
  }
}
