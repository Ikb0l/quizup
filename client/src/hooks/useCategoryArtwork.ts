import { useEffect, useState, type RefObject } from 'react';
import { artworkKey, loadCategoryArtwork, peekCategoryArtwork, type ArtworkPriority, type ArtworkSource } from '../shared/lib/categoryArtworkCache';

export function useCategoryArtwork(
  source: ArtworkSource,
  ref: RefObject<HTMLSpanElement | null>,
  priority: ArtworkPriority = 'auto',
) {
  const { id, url } = source;
  const key = artworkKey(source);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [settled, setSettled] = useState<{ key: string; src?: string }>({ key: '' });
  // A remounted topic uses its decoded cover on the very first render.
  const src = peekCategoryArtwork(source) || (settled.key === key ? settled.src : undefined);
  useEffect(() => {
    if (priority === 'high' || !ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, priority]);
  useEffect(() => {
    if (!key || (!visible && priority !== 'high')) return;
    let current = true;
    void loadCategoryArtwork({ id, url }, priority).then(
      value => { if (current) setSettled({ key, src: value }); },
      () => { if (current) setSettled({ key }); },
    );
    return () => { current = false; };
  }, [id, url, key, visible, priority]);
  return { src, loading: !!key && !src && settled.key !== key };
}
