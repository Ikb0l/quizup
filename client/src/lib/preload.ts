/** Share an in-flight resource request; failed requests remain retryable. */
export function preloadable<T>(importModule: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  const load = () => {
    if (!pending) pending = importModule().catch(error => { pending = undefined; throw error; });
    return pending;
  };
  return { load, preload: () => { void load().catch(() => {}); } };
}

/** Warm only the HTTP cache: a failed fetch must never poison the module map. */
export function assetPreload(url: string, request: typeof fetch = fetch) {
  return preloadable(async () => {
    const response = await request(url, { credentials: 'same-origin', priority: 'low' });
    if (!response.ok) throw new Error('Screen asset unavailable: ' + response.status);
    await response.arrayBuffer();
  });
}

/** Coalesce shared dependencies and bound speculative downloads across screens. */
export function createAssetWarmer(request: typeof fetch = fetch, allowed = () => true) {
  const resources = new Map<string, ReturnType<typeof assetPreload>>();
  const queue: (() => void)[] = [];
  let active = 0;
  const next = () => {
    if (active >= 3 || !queue.length) return;
    active++;
    queue.shift()!();
  };
  return (url: string) => {
    let resource = resources.get(url);
    if (!resource) {
      resource = preloadable(() => new Promise<void>((resolve, reject) => {
        queue.push(() => {
          const finish = () => { active--; next(); };
          if (!allowed()) { reject(new Error('Screen warmup paused')); finish(); return; }
          // Keep the slot until the entire body has warmed the HTTP cache.
          void assetPreload(url, request).load().then(resolve, reject).finally(finish);
        });
        next();
      }));
      resources.set(url, resource);
    }
    return resource.load();
  };
}

export function canPrefetch(connection?: { saveData?: boolean; effectiveType?: string }) {
  return !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType || '');
}
