import { memo } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** Keep the fire texture on the compositor; no continuously repainted SVG noise. */
export const LeaderFire = memo(function LeaderFire({ active = true }: { active?: boolean }) {
  const enabled = useMotionEnabled();
  const motion = enabled && active;
  return (
    <i className="duel-scoreboard__leader-glow" data-active={motion || undefined} aria-hidden="true">
      <img className="duel-scoreboard__fire" src="/art/effects/leader-fire.webp" alt="" width="384" height="384" />
      <b /><b /><b />
    </i>
  );
});
