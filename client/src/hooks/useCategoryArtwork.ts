import { useEffect, useState, type RefObject } from 'react';
import nakama from '../shared/lib/nakama';

// Topic artwork is immutable public game content. Share concurrent reads, bound
// memory and network concurrency, and never fetch an entire topic library at once.
const cache = new Map<string, Promise<string>>();
const queue: (() => void)[] = [];
let active = 0;
function drain() { while (active < 4 && queue.length) { active++; queue.shift()!(); } }
function load(id: string): Promise<string> {
  const existing = cache.get(id);
  if (existing) return existing;
  const pending = new Promise<string>((resolve, reject) => {
    queue.push(() => {
      void nakama.rpc<{ dataUrl: string }>('category_image', { operation: 'read', id }).then(result => {
        if (typeof result.dataUrl !== 'string' || result.dataUrl.length > 131100 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl)) throw new Error('Invalid artwork');
        resolve(result.dataUrl);
      }).catch(reject).finally(() => { active--; drain(); });
    });
    drain();
  }).catch(error => { cache.delete(id); throw error; });
  cache.set(id, pending);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  return pending;
}

export function useCategoryArtwork(id: string | null | undefined, ref: RefObject<HTMLSpanElement | null>) {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [image, setImage] = useState<{ id: string; src?: string }>({ id: '' });
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  useEffect(() => {
    if (!id || !visible) return;
    let current = true;
    void load(id).then(src => { if (current) setImage({ id, src }); }, () => { if (current) setImage({ id }); });
    return () => { current = false; };
  }, [id, visible]);
  return image.id === id ? image.src : undefined;
}
