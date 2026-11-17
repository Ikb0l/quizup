import { frameArtworkSource } from './frameArtworkAssets';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { seasonRewardSource, seasonRewardSrcSet } from './seasonRewardAssets';
import './profile-frames.css';

export type FrameMotion = 'ambient' | 'reveal' | 'hover' | 'off';

/** One canvas and motion policy for every installed frame. Only visible art animates. */
export function FrameArtwork({ frame, mode, className = '' }: { frame: string; mode: FrameMotion; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false), [engaged, setEngaged] = useState(false), [failed, setFailed] = useState(false);
  const motion = useMotionEnabled();
  const [revealFinished, setRevealFinished] = useState(false);
  useEffect(() => {
    if (mode !== 'reveal' || !visible || !motion) return;
    const timer = window.setTimeout(() => setRevealFinished(true), 9000);
    return () => window.clearTimeout(timer);
  }, [mode, visible, motion]);
  useEffect(() => {
    const node = ref.current;
    if (!node || mode === 'off') return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { threshold: .15 });
    observer.observe(node);
    const host = node.closest<HTMLElement>('button, article, .progression-preview, .profile-hero, .profile-public-hero') || node.parentElement!;
    const sync = () => setEngaged(host.matches(':hover') || host.contains(document.activeElement));
    host.addEventListener('pointerenter', sync); host.addEventListener('pointerleave', sync);
    const blur = (event: FocusEvent) => setEngaged(host.matches(':hover') || host.contains(event.relatedTarget as Node | null));
    host.addEventListener('focusin', sync); host.addEventListener('focusout', blur);
    return () => { observer.disconnect(); host.removeEventListener('pointerenter', sync); host.removeEventListener('pointerleave', sync); host.removeEventListener('focusin', sync); host.removeEventListener('focusout', blur); };
  }, [mode]);
  const active = !revealFinished && motion && visible && mode !== 'off' && (mode !== 'hover' || engaged);
  const asset = frameArtworkSource(seasonCosmeticById(frame)?.asset || '/assets/progression/' + frame + '.svg');
  const illustrated = seasonRewardSource(frame);
  return <span ref={ref} className={'progression-portrait__frame profile-frame-artwork ' + (illustrated ? 'profile-frame-artwork--illustrated ' : '') + className} data-artwork={frame} data-theme={seasonCosmeticById(frame)?.theme} data-motion-mode={mode} data-motion={active ? 'active' : 'still'} style={illustrated ? { '--season-art-mask': `url("${illustrated}")` } as CSSProperties : undefined} aria-hidden="true">
    {!failed ? <img src={illustrated || asset + (active ? '#motion' : '')} srcSet={seasonRewardSrcSet(frame)} sizes="(max-width: 700px) 256px, 320px" alt="" width={320} height={320} decoding="async" onError={event => { const image = event.currentTarget; if (illustrated && !image.src.endsWith(asset)) { image.removeAttribute('srcset'); image.src = asset; } else setFailed(true); }} />
      : <svg viewBox="0 0 320 320" fill="none"><circle cx="160" cy="160" r="89" stroke="#c4a568" strokeWidth="10"/><circle cx="160" cy="160" r="96" stroke="#f3dcb0" strokeWidth="2"/></svg>}
  </span>;
}
