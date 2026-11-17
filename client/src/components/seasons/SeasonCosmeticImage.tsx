import { frameArtworkSource } from '../progression/frameArtworkAssets';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { worldCoverSource, worldCoverSrcSet } from '../progression/worldCoverAssets';
import { seasonRewardSource, seasonRewardSrcSet } from '../progression/seasonRewardAssets';
import '../../styles/season-cosmetics.css';

/** Shared generated artwork and motion policy for player and administrator views. */
export function SeasonCosmeticImage({ id, className = '', motion = 'hover', size, motionAllowed = true, sizes, loading = 'lazy', originalCover = false }: {
  id: string; className?: string; motion?: 'ambient' | 'reveal' | 'hover' | 'off'; size?: number | string; motionAllowed?: boolean; sizes?: string; loading?: 'lazy' | 'eager'; originalCover?: boolean;
}) {
  const item = seasonCosmeticById(id);
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false), [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [environmentAllows, setEnvironmentAllows] = useState(false);
  const [finishedReveal, setFinishedReveal] = useState<string | null>(null);
  const revealKey = id + ':' + motion;
  useEffect(() => {
    if (motion !== 'reveal' || !visible || !motionAllowed || !environmentAllows) return;
    const timer = window.setTimeout(() => setFinishedReveal(revealKey), 9000);
    return () => window.clearTimeout(timer);
  }, [revealKey, motion, visible, motionAllowed, environmentAllows]);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const sync = () => setEnvironmentAllows(!!media && !media.matches && !document.hidden);
    sync(); media?.addEventListener('change', sync); document.addEventListener('visibilitychange', sync);
    return () => { media?.removeEventListener('change', sync); document.removeEventListener('visibilitychange', sync); };
  }, []);
  useEffect(() => {
    const node = ref.current;
    if (!node || motion === 'off' || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { threshold: .15 });
    observer.observe(node);
    // The surrounding reward button/row owns keyboard focus and pointer intent.
    const host = node.closest('button, article, .season-reward, .progression-preview, .profile-hero, .profile-public-hero') || node;
    const enter = () => setHovered(true), leave = () => setHovered(false), focus = () => setFocused(true);
    const blur = (event: Event) => { if (!host.contains((event as FocusEvent).relatedTarget as Node | null)) setFocused(false); };
    host.addEventListener('pointerenter', enter); host.addEventListener('pointerleave', leave);
    host.addEventListener('focusin', focus); host.addEventListener('focusout', blur);
    return () => {
      observer.disconnect(); host.removeEventListener('pointerenter', enter); host.removeEventListener('pointerleave', leave);
      host.removeEventListener('focusin', focus); host.removeEventListener('focusout', blur);
    };
  }, [id, motion]);
  if (!item) return null;
  const fallbackAsset = frameArtworkSource(item.asset);
  const active = (motion !== 'reveal' || finishedReveal !== revealKey) && motionAllowed && environmentAllows && visible && motion !== 'off' && (motion !== 'hover' || hovered || focused);
  const artworkStyle = { '--season-art-mask': active && item.kind === 'title' ? `url("${seasonRewardSource(id) || ''}")` : 'none', width: size, height: size && item.kind !== 'cover' && typeof size === 'number' ? size : undefined, aspectRatio: size && item.kind !== 'cover' ? 1 : undefined } as CSSProperties;
  return <span ref={ref} className={'season-cosmetic-art season-cosmetic-art--' + item.kind + ' season-cosmetic-art--illustrated ' + className} data-artwork={id} data-theme={item.theme} data-tier={item.tier || undefined} data-motion-mode={motion} data-motion={active ? 'active' : 'still'} style={artworkStyle} aria-hidden="true">
    {failedId !== id ? <img key={id} src={worldCoverSource(id, originalCover) || seasonRewardSource(id) || fallbackAsset} srcSet={originalCover && item.kind === 'cover' ? undefined : worldCoverSrcSet(id) || seasonRewardSrcSet(id)} sizes={sizes || (item.kind === 'cover' ? '(max-width: 700px) 100vw, 500px' : typeof size === 'number' ? size + 'px' : '(max-width: 359px) 136px, 268px')} alt="" width={item.kind === 'cover' ? 1536 : 640} height={item.kind === 'cover' ? 512 : 640} decoding="async" loading={loading} onError={event => { const image = event.currentTarget; if (!image.src.endsWith(fallbackAsset)) { image.removeAttribute('srcset'); image.src = fallbackAsset; } else setFailedId(id); }} />
      : <svg viewBox="0 0 80 80" fill="none" className="season-cosmetic-art__fallback">{item.kind === 'frame' ? <circle cx="40" cy="40" r="30" stroke="currentColor" strokeWidth="2"/> : <><path d="M15 18q15-6 25 2 10-8 25-2v42q-15-6-25 2-10-8-25-2Z" stroke="currentColor" strokeWidth="3"/><path d="M40 20v42m-17-30 10 2m14 0 10-2M23 42l10 2m14 0 10-2" stroke="currentColor" strokeWidth="2"/></>}</svg>}
  </span>;
}
