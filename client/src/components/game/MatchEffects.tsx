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

// Bounded to recent rounds. Remounts/reconnects must not award the same visual twice.
const presentedReveals = new Set<string>();
function rememberReveal(key: string) {
  presentedReveals.add(key);
  if (presentedReveals.size > 100) presentedReveals.delete(presentedReveals.values().next().value!);
}

/** Decorative reveal motion; exact server totals stay visible throughout. */
export function ScoreAwards({ awards }: { awards: ScoreAward[] }) {
  const motion = useMatchMotion();
  const layer = useRef<HTMLDivElement>(null);
  const pacing = useGameStore((state) => state.matchPacing);
  const roundKey = useGameStore(state => `${state.matchId}:${state.currentQuestion?.questionNumber}:${state.currentQuestion?.question.id}`);
  const signature = awards.map((award) => `${award.userId}:${award.points}`).join('|');

  useLayoutEffect(() => {
    const root = layer.current?.closest('.duel');
    const answer = root?.querySelector('.duel-answer--correct');
    if (!motion || document.hidden) { rememberReveal(roundKey); return; }
    if (!root || !answer || !layer.current || presentedReveals.has(roundKey)) return;
    const duration = Math.min(620, pacing.revealEffectsMs, pacing.revealDelayMs);
    const railDuration = Math.min(900, pacing.revealEffectsMs, pacing.revealDelayMs);
    if (duration <= 0) { rememberReveal(roundKey); return; }
    const animations: Animation[] = [];
    // Defer claiming the round until paint, so StrictMode's cleanup is harmless.
    const frame = requestAnimationFrame(() => {
      if (presentedReveals.has(roundKey) || !layer.current) return;
      rememberReveal(roundKey);
      const origin = answer.getBoundingClientRect();
      const layerBounds = layer.current.getBoundingClientRect();
      // Offscreen reading answers use the visible feedback area below the scoreboard.
      const startY = Math.min(window.innerHeight - 48, Math.max(220, origin.y + origin.height / 2));
      const moment = root.querySelector('.match-round-moment[data-moment]');
      if (moment) animations.push(moment.animate([
        { opacity: .3, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' },
      ], { duration: Math.min(280, duration), easing: 'ease-out' }));
      const sheen = answer.querySelector('.duel-answer__sheen');
      if (sheen) animations.push(sheen.animate([
        { opacity: 0, transform: 'translateX(-100%)' },
        { opacity: .8, transform: 'translateX(-25%)', offset: .35 },
        { opacity: 0, transform: 'translateX(100%)' },
      ], { duration: Math.min(480, duration), easing: 'ease-out' }));
      root.querySelectorAll('.duel-answer--correct .duel-answer__impact, .duel-answer--wrong[aria-pressed="true"] .duel-answer__impact').forEach(impact => {
        animations.push(impact.animate([{ opacity: .9 }, { opacity: 0 }], { duration: Math.min(350, duration), easing: 'ease-out' }));
      });
      const mark = answer.querySelector('.duel-answer__mark');
      if (mark) animations.push(mark.animate([
        { transform: 'scale(.7)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' },
      ], { duration: Math.min(240, duration), easing: 'ease-out' }));
      const check = mark?.querySelector('path');
      if (check) animations.push(check.animate([
        { strokeDasharray: '32', strokeDashoffset: '32' },
        { strokeDasharray: '32', strokeDashoffset: '0' },
      ], { duration: Math.min(230, duration), easing: 'ease-out' }));
      answer.querySelectorAll('.duel-answer__sparkles i').forEach((spark, index) => {
        const dx = index % 2 ? 20 : -20;
        const dy = index < 2 ? -18 : 18;
        animations.push(spark.animate([
          { opacity: 0, transform: 'translate(0, 0) scale(.5)' },
          { opacity: .9, transform: `translate(${dx * .3}px, ${dy * .3}px) scale(1)`, offset: .2 },
          { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.2) rotate(90deg)` },
        ], { duration: Math.min(420, duration), easing: 'ease-out' }));
      });
      moment?.querySelectorAll('.match-streak__burst b').forEach((spark, index) => {
        const angle = Math.PI * (.85 + index * .45);
        const dx = Math.cos(angle) * 23, dy = Math.sin(angle) * 16;
        animations.push(spark.animate([
          { opacity: 0, transform: 'translate(0, 0) scale(.6)' },
          { opacity: 1, transform: `translate(${dx * .3}px, ${dy * .3}px) scale(1)`, offset: .2 },
          { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.2)` },
        ], { duration: Math.min(520, duration), easing: 'ease-out' }));
      });
      const flame = moment?.querySelector('.match-streak > svg');
      if (flame) animations.push(flame.animate([
        { transform: 'scale(.65) rotate(-12deg)' },
        { transform: 'scale(1.2) rotate(6deg)', offset: .45 },
        { transform: 'scale(1) rotate(0)' },
      ], { duration: Math.min(360, duration), easing: 'ease-out' }));
      if (moment?.getAttribute('data-lead')) {
        const crown = root.querySelector('[data-leading] .duel-scoreboard__leader-crown');
        if (crown) animations.push(crown.animate([
          { transform: 'scale(.8) rotate(-10deg)' },
          { transform: 'scale(1.15) rotate(8deg)', offset: .5 },
          { transform: 'scale(1) rotate(0)' },
        ], { duration: Math.min(420, duration), easing: 'ease-out' }));
      }
      const wrong = root.querySelector('.duel-answer--wrong[aria-pressed="true"] .duel-answer__body');
      if (wrong) animations.push(wrong.animate([
        { transform: 'translateX(0)' }, { transform: 'translateX(-3px)' },
        { transform: 'translateX(3px)' }, { transform: 'translateX(0)' },
      ], { duration: Math.min(220, duration), easing: 'ease-out' }));
      const players = [...root.querySelectorAll<HTMLElement>('[data-score-player]')];
      const rails = [...root.querySelectorAll<HTMLElement>('[data-score-rail]')];
      layer.current.querySelectorAll<HTMLElement>('[data-award-player]').forEach((group) => {
        const player = players.find((item) => item.dataset.scorePlayer === group.dataset.awardPlayer);
        const portrait = player?.querySelector('.duel-avatar');
        if (!portrait) return;
        const rail = rails.find(item => item.dataset.scoreRail === group.dataset.awardPlayer);
        const fill = rail?.querySelector('span');
        if (rail && fill) {
          const ceiling = Math.max(1, Number(rail.getAttribute('aria-valuemax')));
          const after = Number(rail.getAttribute('aria-valuenow'));
          const before = Number(rail.dataset.scoreBefore ?? Math.max(0, after - Number(group.dataset.awardPoints)));
          const fraction = (score: number) => Math.max(0, Math.min(1, score / ceiling));
          const chargeTiming = { duration: railDuration * .8, easing: 'cubic-bezier(.2,.8,.2,1)' };
          animations.push(fill.animate([
            { transform: `scaleY(${fraction(before)})` },
            { transform: `scaleY(${fraction(after)})` },
          ], chargeTiming));
          const level = rail.querySelector('.duel-score-rail__level');
          if (level) animations.push(level.animate([
            { transform: `translateY(${(1 - fraction(before)) * 100}%)` },
            { transform: `translateY(${(1 - fraction(after)) * 100}%)` },
          ], chargeTiming));
          const cap = rail.querySelector('.duel-score-rail__cap');
          if (cap) animations.push(cap.animate([
            { opacity: .65, transform: 'scaleX(.75)' },
            { opacity: 1, transform: 'scaleX(1.15)', offset: .35 },
            { opacity: 1, transform: 'scaleX(1)' },
          ], { duration: railDuration, easing: 'ease-out' }));
          const shine = rail.querySelector('.duel-score-rail__shine');
          if (shine) animations.push(shine.animate([
            { opacity: 0, transform: 'translateY(85%)' },
            { opacity: .9, transform: 'translateY(20%)', offset: .3 },
            { opacity: .65, transform: 'translateY(-30%)', offset: .65 },
            { opacity: 0, transform: 'translateY(-85%)' },
          ], { duration: railDuration, easing: 'ease-out' }));
          const flash = rail.querySelector('.duel-score-rail__flash');
          if (flash) animations.push(flash.animate([
            { opacity: 0 }, { opacity: .85, offset: .25 }, { opacity: .3, offset: .65 }, { opacity: 0 },
          ], { duration: railDuration, easing: 'ease-out' }));
        }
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
        const score = player?.querySelector('.duel-score-value');
        if (score) animations.push(score.animate([
          { transform: 'scale(1)' }, { transform: 'scale(1.09)' }, { transform: 'scale(1)' },
        ], { duration: Math.min(230, duration * .4), delay: duration * .6, easing: 'ease-out' }));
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
    });
    const cancel = () => { cancelAnimationFrame(frame); rememberReveal(roundKey); animations.forEach((animation) => animation.cancel()); };
    // A moving viewport invalidates measured destinations; don't fly to stale coordinates.
    root.addEventListener('scroll', cancel, { passive: true, capture: true });
    window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      cancelAnimationFrame(frame);
      animations.forEach((animation) => animation.cancel());
      root.removeEventListener('scroll', cancel, true);
      window.removeEventListener('resize', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [motion, pacing.revealEffectsMs, pacing.revealDelayMs, signature, roundKey]);

  if (!motion) return null;
  return (
    <div className="duel-score-awards" ref={layer} aria-hidden="true">
      {awards
        .filter((award) => award.points > 0)
        .map((award) => (
          <div key={award.userId} data-award-player={award.userId} data-award-points={award.points} data-tone={award.tone}>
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
