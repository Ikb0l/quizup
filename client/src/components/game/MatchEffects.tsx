import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';

const readSystemMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const subscribeSystemMotion = (listener: () => void) => {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};

function useMatchMotion() {
  const systemReduced = useSyncExternalStore(subscribeSystemMotion, readSystemMotion, () => true);
  const appReduced = useSettingsStore((state) => state.settings.reducedMotion);
  return !systemReduced && !appReduced;
}

/** A short round cue, never a gameplay phase or an input-blocking overlay. */
export function RoundCue({ current, total }: { current: number; total: number }) {
  const { t } = useTranslation();
  const motion = useMatchMotion();
  const cue = useRef<HTMLDivElement>(null);
  const pacing = useGameStore((state) => state.matchPacing);
  const started = useGameStore((state) => state.questionStartServerMs);
  const offset = useGameStore((state) => state.serverTimeOffsetMs);
  const limit = useGameStore((state) => state.timeLimitMs);

  useLayoutEffect(() => {
    if (!motion || !pacing.roundPulseEnabled || !cue.current || document.hidden) return;
    // Reconnects and background resumes must not replay an already elapsed cue.
    const elapsed = started == null ? 0 : Math.max(0, Date.now() - (offset || 0) - started);
    const end = Math.min(1100, pacing.roundPulseCompleteDelayMs, limit * 0.2);
    const start = Math.min(pacing.roundPulseStartDelayMs, end * 0.2);
    if (elapsed >= end || end <= start) return;
    const animation = cue.current.animate(
      [
        { opacity: 0, transform: 'translateY(8px) scale(.96)', offset: 0 },
        { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.2 },
        { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.65 },
        { opacity: 0, transform: 'translateY(-8px) scale(1)', offset: 1 },
      ],
      { duration: end - start, delay: start - elapsed, easing: 'ease-out' }
    );
    const cancel = () => animation.cancel();
    document.addEventListener('visibilitychange', cancel);
    return () => {
      animation.cancel();
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [motion, pacing, started, offset, limit, current]);

  if (!motion || !pacing.roundPulseEnabled) return null;
  return (
    <div className="duel-round-cue" ref={cue} aria-hidden="true">
      <span>{t(current === total ? 'matchMotion.finalRound' : 'matchMotion.round')}</span>
      <strong>{String(current).padStart(2, '0')}</strong>
      <span className="duel-round-cue__total">/ {total}</span>
    </div>
  );
}

export type ScoreAward = { userId: string; points: number; tone: 'you' | 'opponent' };

/** WAAPI owns only the decorative trails/halos. Exact server totals stay visible. */
export function ScoreAwards({ awards }: { awards: ScoreAward[] }) {
  const motion = useMatchMotion();
  const layer = useRef<HTMLDivElement>(null);
  const pacing = useGameStore((state) => state.matchPacing);
  const signature = awards.map((award) => `${award.userId}:${award.points}`).join('|');

  useLayoutEffect(() => {
    const root = layer.current?.closest('.duel');
    const answer = root?.querySelector('.duel-answer--correct');
    if (!motion || !root || !answer || !layer.current || document.hidden) return;
    const duration = Math.min(850, pacing.revealEffectsMs, pacing.revealDelayMs);
    if (duration <= 0) return;
    const origin = answer.getBoundingClientRect();
    const layerBounds = layer.current.getBoundingClientRect();
    // Offscreen reading answers use the visible feedback area below the scoreboard.
    const startY = Math.min(window.innerHeight - 48, Math.max(220, origin.y + origin.height / 2));
    const animations: Animation[] = [];
    const players = [...root.querySelectorAll<HTMLElement>('[data-score-player]')];
    layer.current.querySelectorAll<HTMLElement>('[data-award-player]').forEach((group) => {
      const player = players.find((item) => item.dataset.scorePlayer === group.dataset.awardPlayer);
      const portrait = player?.querySelector('.duel-avatar');
      if (!portrait) return;
      const target = portrait.getBoundingClientRect();
      if (target.bottom < 0 || target.top > window.innerHeight) return;
      const startX = origin.x + origin.width / 2 + (group.dataset.tone === 'you' ? -24 : 24);
      const dx = target.x + target.width / 2 - startX;
      const dy = target.y + target.height / 2 - startY;
      group.querySelectorAll<HTMLElement>('.duel-score-flight').forEach((particle, index) => {
        particle.style.left = `${startX - layerBounds.left}px`;
        particle.style.top = `${startY - layerBounds.top}px`;
        animations.push(
          particle.animate(
            [
              { opacity: 0, transform: 'translate(-50%, -50%) scale(.85)', offset: 0 },
              { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.15 },
              {
                opacity: 1,
                transform: `translate(calc(-50% + ${dx * 0.55}px), calc(-50% + ${dy * 0.35}px)) scale(.9)`,
                offset: 0.5,
              },
              {
                opacity: 0,
                transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.3)`,
                offset: 1,
              },
            ],
            {
              duration: duration - index * Math.min(45, duration * 0.05),
              delay: index * Math.min(45, duration * 0.05),
              easing: 'cubic-bezier(.3,0,.25,1)',
            }
          )
        );
      });
      const halo = player?.querySelector('.duel-scoreboard__halo');
      if (halo)
        animations.push(
          halo.animate(
            [
              { opacity: 0, transform: 'scale(.95)' },
              { opacity: 0.85, transform: 'scale(1.08)', offset: 0.3 },
              { opacity: 0, transform: 'scale(1.22)' },
            ],
            {
              duration: Math.min(320, pacing.revealDelayMs - duration * 0.78),
              delay: duration * 0.78,
              easing: 'ease-out',
            }
          )
        );
    });
    const cancel = () => animations.forEach((animation) => animation.cancel());
    // A moving viewport invalidates measured destinations; don't fly to stale coordinates.
    root.addEventListener('scroll', cancel, { passive: true, capture: true });
    window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      cancel();
      root.removeEventListener('scroll', cancel, true);
      window.removeEventListener('resize', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [motion, pacing.revealEffectsMs, pacing.revealDelayMs, signature]);

  if (!motion) return null;
  return (
    <div className="duel-score-awards" ref={layer} aria-hidden="true">
      {awards
        .filter((award) => award.points > 0)
        .map((award) => (
          <div key={award.userId} data-award-player={award.userId} data-tone={award.tone}>
            <span className="duel-score-flight duel-score-flight--points">+{award.points}</span>
            <i className="duel-score-flight duel-score-flight--spark" />
            <i className="duel-score-flight duel-score-flight--spark" />
            <i className="duel-score-flight duel-score-flight--spark" />
            <i className="duel-score-flight duel-score-flight--spark" />
          </div>
        ))}
    </div>
  );
}
