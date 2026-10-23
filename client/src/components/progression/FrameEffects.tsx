import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/progression-frame-effects.css';

export type FrameMotion = 'ambient' | 'reveal' | 'hover' | 'off';
const themes: Record<string, { color: string; kind: string }> = {
  engraved_bronze: { color: '#ffad50', kind: 'fire' },
  silver_quill: { color: '#d7efff', kind: 'feather' },
  laurel_crest: { color: '#f1d883', kind: 'leaf' },
  champion_crown: { color: '#ffd969', kind: 'royal' },
  astrolabe: { color: '#83efed', kind: 'orbit' },
  orbiting_stars: { color: '#c5bcff', kind: 'orbit' },
  prism: { color: '#8cedff', kind: 'frost' },
  amethyst_spires: { color: '#dc8bff', kind: 'arcane' },
  living_branches: { color: '#b5f2a1', kind: 'leaf' },
  lotus: { color: '#ffc2e8', kind: 'petal' },
  solar_halo: { color: '#ffb43d', kind: 'fire' },
  eclipse_crown: { color: '#db9eff', kind: 'arcane' },
};

/** Bounded SVG effects. Only visible profiles run continuously; tiles animate on focus/hover. */
export function FrameEffects({ frame, mode }: { frame: string; mode: FrameMotion }) {
  const ref = useRef<SVGSVGElement>(null);
  const [visible, setVisible] = useState(false);
  const motion = useMotionEnabled();
  const uid = useId().replace(/:/g, '');
  const theme = themes[frame];
  useEffect(() => {
    const node = ref.current;
    if (!node || !theme || mode === 'off') return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { threshold: .15 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [frame, theme, mode]);
  if (!theme || mode === 'off') return null;
  const { kind, color } = theme;
  const running = motion && visible ? 'allowed' : 'paused';
  return <><svg ref={ref} className={'progression-frame-fx progression-frame-fx--' + kind} viewBox="-40 -40 320 320" fill="none" aria-hidden="true" focusable="false" data-mode={mode} data-motion={running} style={{ '--frame-light': color } as CSSProperties}>
    <defs>
      <radialGradient id={uid + 'aura'}><stop offset=".55" stopColor={color} stopOpacity="0" /><stop offset=".67" stopColor={color} stopOpacity=".27" /><stop offset=".87" stopColor={color} stopOpacity=".06" /><stop offset="1" stopColor={color} stopOpacity="0" /></radialGradient>
      <linearGradient id={uid + 'flame'} x1="0" y1="1" x2=".3" y2="0"><stop stopColor={color} stopOpacity=".1" /><stop offset=".55" stopColor={color} stopOpacity=".8" /><stop offset="1" stopColor="#fff5d6" stopOpacity=".1" /></linearGradient>
      <mask id={uid + 'edge'}><path d="M-40-40h320v320H-40z" fill="white" /><circle cx="120" cy="120" r="89" fill="black" /></mask>
    </defs>
    <g mask={'url(#' + uid + 'edge)'}>
      <circle className="frame-fx__aura" cx="120" cy="120" r="145" fill={'url(#' + uid + 'aura)'} />
      <g className="frame-fx__sheen"><circle cx="120" cy="120" r="94" stroke={color} strokeWidth="2" strokeDasharray="26 135 6 180" strokeLinecap="round" /></g>
      {(kind === 'fire' || kind === 'arcane') && [-1, 1].map(side => <g key={side} transform={`translate(120 120) scale(${side} 1)`}>
        <path className="frame-fx__flame" d="M71 84C108 43 89 19 104-16c12 16 13 28 8 40 21-27 9-46 18-70 8 34 24 50 7 84-8 26-39 48-66 46Z" fill={'url(#' + uid + 'flame)'} />
      </g>)}
      {kind === 'arcane' && <g className="frame-fx__lightning" stroke={color} strokeWidth="1.5" strokeLinejoin="round"><path d="m19 177-12-28 13-9-12-25 13 3-5-33 14-19M216 53l14 26-11 17 15 20-10 16 7 24-13 16" /><path d="m76 23 17-9 7 9 20-15 12 11 21-6 14 13" stroke="#f6daff" strokeWidth=".8" /></g>}
      {kind === 'orbit' && <g className="frame-fx__orbit"><circle cx="120" cy="120" r="121" stroke={color} strokeOpacity=".2" strokeWidth=".7" /><path d="M120-1a121 121 0 0 1 66 20" stroke={color} strokeWidth="1.5" strokeLinecap="round" /><path d="m120-9 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#fff" /><circle cx="120" cy="241" r="3" fill={color} /></g>}
      {Array.from({ length: kind === 'fire' ? 10 : 7 }, (_, i) => {
        const angle = (i * 137.5 + 12) * Math.PI / 180;
        const radius = 112 + (i % 3) * 12;
        const x = 120 + Math.cos(angle) * radius, y = 120 + Math.sin(angle) * radius;
        return <g key={i} transform={`translate(${x} ${y})`}><g className="frame-fx__particle" style={{ '--particle-delay': (-i * .71) + 's', '--particle-drift': ((i % 2 ? 1 : -1) * 8) + 'px' } as CSSProperties}>
          {kind === 'petal' || kind === 'leaf' || kind === 'feather'
            ? <path d={kind === 'feather' ? 'M-3 5Q-7-3 4-9 8-1-3 5ZM-3 5 4-7' : 'M0 5C-8 0-5-6 1-8 8-3 6 3 0 5Z'} fill={color} stroke="#fff" strokeWidth=".35" />
            : kind === 'frost' ? <path d="m0-7 3 6-3 7-3-7Z" fill={color} stroke="#fff" strokeWidth=".5" />
              : kind === 'royal' || kind === 'orbit' ? <path d="M0-4 1-1 4 0 1 1 0 4-1 1-4 0-1-1Z" fill="#fff4d9" />
                : <ellipse rx="1.3" ry="2.5" fill={color} />}
        </g></g>;
      })}
    </g>
  </svg>
    {(kind === 'fire' || kind === 'arcane') && <span className="progression-frame-ribbons" aria-hidden="true" data-mode={mode} data-motion={running} style={{ '--frame-light': color } as CSSProperties}>
      <i className="frame-fx__ribbon" />
    </span>}
  </>;
}
