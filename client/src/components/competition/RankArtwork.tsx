import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { rankArtworkDefinition, rankArtworkSource } from '../../lib/ranks/artwork';
import '../../styles/rank-artwork.css';

// Decorative rank artwork. Names, thresholds and eligibility remain server-defined.
function RankVector({ tier = 'neutral' }: { tier?: string }) {
  const id = useId().replace(/:/g, '');
  const colors: Record<string, [string, string, string]> = {
    bronze: ['#ffd19d', '#b86a3b', '#663623'],
    silver: ['#f5fbff', '#9dbad0', '#41556b'],
    gold: ['#fff3bf', '#edb941', '#94641e'],
    platinum: ['#d9fff6', '#55d2bb', '#196c68'],
    diamond: ['#e2f8ff', '#64b9fa', '#31529a'],
    master: ['#f6dcff', '#c07ee8', '#703aa2'],
    grandmaster: ['#fff0da', '#fa957b', '#b43e52'],
    neutral: ['#f5fbff', '#92a7c0', '#45556e'],
  };
  const [light, metal, shadow] = colors[tier] || colors.neutral;
  const winged = ['platinum', 'diamond', 'master', 'grandmaster'].includes(tier);
  const diamond = ['diamond', 'master', 'grandmaster'].includes(tier);
  return (
    <svg className="rank-artwork__fallback" viewBox="0 0 160 176" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + 'metal'} x1="30" y1="28" x2="130" y2="146" gradientUnits="userSpaceOnUse">
          <stop stopColor={light} />
          <stop offset=".42" stopColor={metal} />
          <stop offset=".55" stopColor={light} />
          <stop offset="1" stopColor={shadow} />
        </linearGradient>
        <linearGradient id={id + 'face'} x1="80" y1="36" x2="80" y2="139" gradientUnits="userSpaceOnUse">
          <stop stopColor={shadow} />
          <stop offset="1" stopColor="#172337" />
        </linearGradient>
      </defs>
      <path d="m48 116-9 42 25-9 16 19 13-33 18 22 13-14 20 1-27-41" fill={shadow} />
      <path d="m48 119-4 28 19-7 17 17 8-26" fill={metal} />
      {winged && (
        <>
          <path
            d="M47 52 8 42l13 20-16-2 22 23-15-1 28 24 10-18M113 52l39-10-13 20 16-2-22 23 15-1-28 24-10-18"
            fill={'url(#' + id + 'metal)'}
          />
          <path d="m16 50 29 16M19 69l25 13m100-32-29 16m26 3-25 13" stroke={shadow} strokeWidth="2" />
        </>
      )}
      <path
        d={
          diamond
            ? 'M80 8 129 39 137 92 111 134 80 153 49 134 23 92 31 39Z'
            : 'M80 18 129 38v54c0 26-29 48-49 59-20-11-49-33-49-59V38Z'
        }
        fill={'url(#' + id + 'metal)'}
        stroke={light}
        strokeWidth="2"
      />
      <path
        d="m80 31 36 16v43c0 21-21 39-36 49-15-10-36-28-36-49V47Z"
        fill={'url(#' + id + 'face)'}
        stroke={shadow}
        strokeWidth="2"
      />
      <path d="m80 39 28 13v36c0 16-15 31-28 42-13-11-28-26-28-42V52Z" stroke={metal} strokeOpacity=".55" />
      <path
        d="M89 53 62 86h18l-9 27 29-39H82Z"
        fill={'url(#' + id + 'metal)'}
        stroke={light}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {['gold', 'platinum', 'diamond', 'master', 'grandmaster'].includes(tier) && (
        <path d="m80 12 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z" fill={light} stroke={shadow} />
      )}
      {['master', 'grandmaster'].includes(tier) && (
        <>
          <path d="m49 27 2 4 5 1-4 3 1 5-4-2-4 2 1-5-4-3 5-1Z" fill={light} />
          <path d="m111 27 2 4 5 1-4 3 1 5-4-2-4 2 1-5-4-3 5-1Z" fill={light} />
        </>
      )}
      <path
        d="m48 45 15-7M112 93c-4 17-19 30-29 37"
        stroke={light}
        strokeWidth="2"
        strokeLinecap="round"
        opacity=".7"
      />
    </svg>
  );
}


export type RankArtworkMotion = 'quiet' | 'showcase' | 'reveal';
/** Decorative only: the server supplies the tier, name and earned rating. */
export function RankArtwork({ tier = 'neutral', asset, motion = 'showcase', className = '' }: {
  tier?: string; asset?: string | null; motion?: RankArtworkMotion; className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState('');
  const definition = rankArtworkDefinition(tier);
  const preferred = rankArtworkSource(tier, asset, motion === 'quiet');
  const fallback = rankArtworkSource(tier, undefined, motion === 'quiet');
  const source = preferred && !failed.includes(preferred) ? preferred : fallback && !failed.includes(fallback) ? fallback : null;
  const ready = !source || loaded === source;
  useEffect(() => {
    const element = ref.current;
    if (!element || motion === 'quiet') return;
    if (typeof IntersectionObserver === 'undefined') { element.dataset.visible = String(!document.hidden); return; }
    let visible = false;
    const update = () => { element.dataset.visible = String(visible && !document.hidden); };
    const observer = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? false; update(); });
    observer.observe(element);
    document.addEventListener('visibilitychange', update);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, [motion]);
  return <span ref={ref} className={'rank-artwork' + (ready ? ' is-ready' : '') + (source ? ' has-image' : '') + ' ' + className}
    data-tier={tier} data-motion={motion} data-prestige={definition.prestige} aria-hidden="true"
    style={{ '--rank-accent': definition.accent, '--rank-glow': definition.glow, '--rank-mask': source ? `url(${JSON.stringify(source)})` : 'none' } as CSSProperties}>
    <span className="rank-artwork__aura" />
    <span className="rank-artwork__body">
      {(!source || !ready) && <RankVector tier={tier} />}
      {source && <img key={source} className="rank-artwork__image" src={source} width="512" height="512" alt="" decoding="async" draggable={false}
        onLoad={() => setLoaded(source)} onError={() => setFailed(previous => previous.includes(source) ? previous : [...previous, source])} />}
      {source && <span className="rank-artwork__shine" />}
    </span>
    {definition.prestige >= 5 && motion !== 'quiet' && <span className="rank-artwork__stars"><i /><i /><i /></span>}
  </span>;
}
