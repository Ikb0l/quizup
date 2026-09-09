import type { CSSProperties } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** A single decorative burst. It never controls match state or blocks input. */
export function MatchCelebration() {
  const motion = useMotionEnabled();
  return (
    <div className="duel-celebration" aria-hidden="true" data-motion={motion ? 'running' : 'paused'}>
      <span className="duel-celebration__halo" />
      {Array.from({ length: 48 }, (_, index) => {
        const angle = (index / 48) * Math.PI * 2;
        return (
          <i
            key={index}
            style={
              {
                '--spark-start': `${8 + (index * 37) % 84}%`,
                '--spark-x': `${Math.cos(angle) * 90}px`,
                '--spark-y': `${320 + index % 7 * 36}px`,
                '--spark-turn': `${180 + index * 41}deg`,
                '--spark-delay': `${(index % 12) * 95}ms`,
              } as CSSProperties
            }
          />
        );
      })}
    </div>
  );
}
