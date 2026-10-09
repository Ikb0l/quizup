import { useEffect, useRef, useState } from 'react';
import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import '../../styles/season-cosmetics.css';

/** SVGs are inert images. The local #motion fragment enables finite CSS effects;
 * compact views, reduced motion, hidden tabs and offscreen previews stay still. */
export function SeasonCosmeticImage({ id, className = '', motion = 'hover', size, motionAllowed = true }: {
  id: string; className?: string; motion?: 'ambient' | 'reveal' | 'hover' | 'off'; size?: number; motionAllowed?: boolean;
}) {
  const item = seasonCosmeticById(id);
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false), [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [environmentAllows, setEnvironmentAllows] = useState(false);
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
  const active = motionAllowed && environmentAllows && visible && motion !== 'off' && (motion !== 'hover' || hovered || focused);
  return <span ref={ref} className={'season-cosmetic-art season-cosmetic-art--' + item.kind + ' ' + className} data-artwork={id} data-motion={active ? 'active' : 'still'} style={size ? { width: size, height: item.kind === 'cover' ? undefined : size } : undefined} aria-hidden="true">
    {failedId !== id ? <img key={id} src={item.asset + (active ? '#motion' : '')} alt="" width={item.kind === 'cover' ? 1200 : 320} height={item.kind === 'cover' ? 480 : 320} decoding="async" loading="lazy" onError={() => setFailedId(id)} />
      : <svg viewBox="0 0 80 80" fill="none" className="season-cosmetic-art__fallback">{item.kind === 'frame' ? <circle cx="40" cy="40" r="30" stroke="currentColor" strokeWidth="2"/> : <><path d="M15 18q15-6 25 2 10-8 25-2v42q-15-6-25 2-10-8-25-2Z" stroke="currentColor" strokeWidth="3"/><path d="M40 20v42m-17-30 10 2m14 0 10-2M23 42l10 2m14 0 10-2" stroke="currentColor" strokeWidth="2"/></>}</svg>}
  </span>;
}
