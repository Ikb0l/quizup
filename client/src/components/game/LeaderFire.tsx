import { useId } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** One transparent fire texture; heat distortion never touches the portrait. */
export function LeaderFire() {
  const motion = useMotionEnabled();
  const filterId = `leader-heat-${useId().replace(/:/g, '')}`;
  return (
    <i className="duel-scoreboard__leader-glow" aria-hidden="true">
      <svg className="duel-scoreboard__fire" viewBox="0 0 384 384" focusable="false">
        <defs>
          <filter id={filterId} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency=".014 .022" numOctaves="2" seed="8" result="heat">
              {motion && <animate attributeName="baseFrequency" values=".014 .022;.017 .026;.013 .024;.014 .022" dur="2.8s" repeatCount="indefinite" />}
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" in2="heat" scale={motion ? 9 : 0} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <image href="/art/effects/leader-fire.webp" width="384" height="384" filter={`url(#${filterId})`} />
      </svg>
      <b /><b /><b />
    </i>
  );
}
