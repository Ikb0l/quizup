import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { createRevealMotion } from '../../lib/gameplay/revealMotion';
import { animateAnswerBurst, animatePortraits, animateRailGain } from '../../lib/gameplay/matchBarMotion';
import type { RoundMoment } from '../../lib/gameplay/matchMoments';
import { animateMoment, measureMoment } from '../../lib/gameplay/matchMomentMotion';
import { CrownIcon, CheckIcon } from '../ui/Icons';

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

/** One cancellable timeline; exact server totals stay visible throughout. */
export function ScoreAwards({ awards, streak = 0, moment }: { awards: ScoreAward[]; streak?: number; moment?: RoundMoment | null }) {
  const { t } = useTranslation();
  const motion = useMatchMotion();
  const layer = useRef<HTMLDivElement>(null);
  const pacing = useGameStore((state) => state.matchPacing);
  const roundKey = useGameStore(state => `${state.matchId}:${state.currentQuestion?.questionNumber}:${state.currentQuestion?.question.id}`);
  const signature = awards.map((award) => `${award.userId}:${award.points}`).join('|');
  const milestone = moment?.kind === 'streak';
  const tier = moment?.tier ?? 0;
  const kind = moment?.kind;

  useLayoutEffect(() => {
    const root = layer.current?.closest('.duel');
    const answer = root?.querySelector('.duel-answer--correct');
    if (!motion || document.hidden) { rememberReveal(roundKey); return; }
    if (!root || !answer || !layer.current || presentedReveals.has(roundKey)) return;
    const budget = Math.max(0, Math.min(1100, pacing.revealEffectsMs, pacing.revealDelayMs));
    if (!budget || typeof answer.animate !== 'function') { rememberReveal(roundKey); return; }
    const timeline = createRevealMotion(budget);
    const { play, burst } = timeline;
    const compact = budget < 320;
    // Award the points first; the large headline then gets its own clear space.
    const landing = compact ? 0 : budget * (kind ? .28 : .48);
    const punch = Math.min(350, budget - landing);
    // Let the confirmed answers paint before measuring them. Starting in the
    // next frame avoids forcing that first layout and all FX setup into one task.
    // StrictMode's first setup can still be cancelled before claiming the reveal.
    const present = () => {
      if (presentedReveals.has(roundKey) || !layer.current || document.hidden) return;
      rememberReveal(roundKey);

      // Finish ALL geometry reads before starting animations or writing positions.
      const origin = answer.getBoundingClientRect();
      const bounds = layer.current.getBoundingClientRect();
      const players = [...root.querySelectorAll<HTMLElement>('[data-score-player]')];
      const rails = [...root.querySelectorAll<HTMLElement>('[data-score-rail]')];
      const destinations = [...layer.current.querySelectorAll<HTMLElement>('[data-award-player]')].map(group => {
        const player = players.find(item => item.dataset.scorePlayer === group.dataset.awardPlayer);
        const score = player?.querySelector('.duel-score-value');
        return { group, player, score, target: score?.getBoundingClientRect(), rail: rails.find(item => item.dataset.scoreRail === group.dataset.awardPlayer) };
      });
      const celebration = layer.current.querySelector<HTMLElement>('.match-streak-celebration');
      const placement = celebration ? measureMoment(root, bounds) : null;
      const startY = Math.max(bounds.top + 48, Math.min(Math.min(bounds.bottom, window.innerHeight) - 48, origin.y + origin.height / 2));
      const moment = root.querySelector('.match-round-moment[data-moment]');
      const ownCorrect = players[0]?.querySelector<HTMLElement>('.duel-portrait')?.dataset.result === 'correct';
      animateAnswerBurst(layer.current.querySelector('.duel-answer-burst'), origin, bounds, timeline, ownCorrect);
      animatePortraits(players, timeline, landing, punch);
      play(moment, [{ opacity: .5, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], 180);
      play(answer.querySelector('.duel-answer__sheen'), [
        { opacity: 0, transform: 'translateX(-100%)' },
        { opacity: 1, transform: 'translateX(-20%)', offset: .25 },
        { opacity: 0, transform: 'translateX(100%)' },
      ], 340);
      root.querySelectorAll('.duel-answer--correct .duel-answer__impact, .duel-answer--wrong[aria-pressed="true"] .duel-answer__impact').forEach(impact => {
        play(impact, [{ opacity: 1 }, { opacity: 0 }], 300);
      });
      play(answer.querySelector('.duel-answer__mark'), [
        { transform: 'scale(.4) rotate(-25deg)' }, { transform: 'scale(1.3) rotate(8deg)', offset: .45 }, { transform: 'scale(1)' },
      ], 300);
      answer.querySelectorAll('.duel-answer__sparkles i').forEach((spark, index) => {
        const dx = index % 2 ? 32 : -32;
        const dy = index < 2 ? -24 : 24;
        play(spark, [
          { opacity: 0, transform: 'scale(.4)' },
          { opacity: 1, transform: `translate(${dx * .3}px, ${dy * .3}px) scale(1.5)`, offset: .15 },
          { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.2) rotate(120deg)` },
        ], 380);
      });
      const wrong = root.querySelector('.duel-answer--wrong[aria-pressed="true"] .duel-answer__body');
      play(wrong, [
        { transform: 'translateX(0)' }, { transform: 'translateX(-4px)' },
        { transform: 'translateX(3px)' }, { transform: 'translateX(-1px)' }, { transform: 'translateX(0)' },
      ], 220);
      play(moment?.querySelector('.match-streak > svg'), [
        { transform: 'scale(.6) rotate(-18deg)' }, { transform: 'scale(1.35) rotate(8deg)', offset: .4 }, { transform: 'scale(1)' },
      ], 360);
      moment?.querySelectorAll('.match-streak__burst b').forEach((spark, index) => {
        const angle = Math.PI * (.85 + index * .45);
        const dx = Math.cos(angle) * 28, dy = Math.sin(angle) * 16;
        play(spark, [
          { opacity: 0, transform: 'scale(.5)' },
          { opacity: 1, transform: `translate(${dx * .3}px, ${dy * .3}px) scale(1.3)`, offset: .2 },
          { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.2)` },
        ], punch, landing);
      });
      if (moment?.getAttribute('data-lead')) {
        play(root.querySelector('[data-leading] .duel-scoreboard__leader-crown'), [
          { transform: 'translateY(-9px) scale(.5) rotate(-20deg)' },
          { transform: 'translateY(2px) scale(1.3) rotate(8deg)', offset: .45 }, { transform: 'none' },
        ], punch, landing);
      }
      destinations.forEach(({ group, player, score, target, rail }) => {
        if (!target || target.bottom < 0 || target.top > window.innerHeight) return;
        const own = group.dataset.tone === 'you';
        const startX = Math.max(bounds.left + 58, Math.min(bounds.right - 58, origin.x + origin.width / 2 + (own ? -24 : 24)));
        const x = target.x + target.width / 2;
        const y = target.y + target.height / 2;
        const dx = x - startX, dy = y - startY;
        const impact = group.querySelector<HTMLElement>('.duel-score-impact');
        if (impact) { impact.style.left = `${x - bounds.left}px`; impact.style.top = `${y - bounds.top}px`; }
        if (!compact) group.querySelectorAll<HTMLElement>('.duel-score-flight').forEach((particle, index) => {
          particle.style.left = `${startX - bounds.left}px`;
          particle.style.top = `${startY - bounds.top}px`;
          const delay = index * Math.min(24, landing * .08);
          const arc = own ? -30 : 30;
          play(particle, [
            { opacity: 0, transform: 'translate(-50%, -50%) scale(.35) rotate(-8deg)' },
            { opacity: 1, transform: 'translate(-50%, -70%) scale(1.18) rotate(3deg)', offset: .18 },
            { opacity: 1, transform: `translate(calc(-50% + ${dx * .38 + arc}px), calc(-50% + ${dy * .32}px)) scale(1)`, offset: .5, easing: 'cubic-bezier(.55,0,.85,.5)' },
            { opacity: 0, transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.35)`, offset: 1 },
          ], landing - delay, delay);
        });
        play(score, [
          { transform: 'scale(1)' },
          { transform: `scale(${own ? milestone ? 1.42 : 1.3 : 1.13}) translateY(-2px)`, offset: .22 },
          { transform: 'scale(.96)', offset: .65 }, { transform: 'scale(1)' },
        ], punch, landing);
        impact?.querySelectorAll('.duel-score-impact__ring').forEach((ring, index) => {
          play(ring, [
            { opacity: 0, transform: 'scale(.3)' },
            { opacity: .95, transform: 'scale(.7)', offset: .12 },
            { opacity: 0, transform: `scale(${index ? 1.7 : 2.3})` },
          ], punch, landing + index * punch * .12);
        });
        play(impact?.querySelector('.duel-score-impact__glow'), [
          { opacity: 0, transform: 'scale(.4)' }, { opacity: .9, transform: 'scale(1.2)', offset: .2 }, { opacity: 0, transform: 'scale(1.5)' },
        ], punch, landing);
        if (!compact) burst(impact ?? null, own ? milestone ? 76 : 60 : 32, punch, landing);
        play(player?.querySelector('.duel-scoreboard__halo'), [
          { opacity: 0, transform: 'scale(.8)' }, { opacity: .9, transform: 'scale(1.1)', offset: .25 }, { opacity: 0, transform: 'scale(1.5)' },
        ], punch, landing);
        if (rail) {
          const ceiling = Math.max(1, Number(rail.getAttribute('aria-valuemax')));
          const after = Number(rail.getAttribute('aria-valuenow'));
          const before = Number(rail.dataset.scoreBefore ?? Math.max(0, after - Number(group.dataset.awardPoints)));
          const fraction = (value: number) => Math.max(0, Math.min(1, value / ceiling));
          animateRailGain(rail, fraction(before), fraction(after), timeline, landing + punch * .3, landing, punch, own && milestone);
          play(rail.querySelector('span'), [
            { transform: `scaleY(${fraction(before)})` }, { transform: `scaleY(${fraction(after)})` },
          ], landing + punch * .3);
          play(rail.querySelector('.duel-score-rail__level'), [
            { transform: `translateY(${(1 - fraction(before)) * 100}%)` }, { transform: `translateY(${(1 - fraction(after)) * 100}%)` },
          ], landing + punch * .3);
          play(rail.querySelector('.duel-score-rail__cap'), [
            { opacity: .7, transform: 'scaleX(.7)' }, { opacity: 1, transform: 'scaleX(1.5)', offset: .25 }, { opacity: 1, transform: 'scaleX(1)' },
          ], punch, landing);
          play(rail.querySelector('.duel-score-rail__shine'), [
            { opacity: 0, transform: 'translateY(90%)' },
            { opacity: 1, transform: 'translateY(15%)', offset: .3 },
            { opacity: .8, transform: 'translateY(-40%)', offset: .65 },
            { opacity: 0, transform: 'translateY(-100%)' },
          ], landing + punch);
          play(rail.querySelector('.duel-score-rail__flash'), [
            { opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 0 },
          ], punch, landing);
        }
      });
      if (celebration && placement) animateMoment(celebration, placement, bounds, root, timeline, budget, tier, landing);
    };
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(present); });
    const cancel = () => { cancelAnimationFrame(frame); rememberReveal(roundKey); timeline.cancel(); };
    root.addEventListener('scroll', cancel, { passive: true, capture: true });
    window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      cancelAnimationFrame(frame);
      timeline.cancel();
      root.removeEventListener('scroll', cancel, true);
      window.removeEventListener('resize', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [motion, pacing.revealEffectsMs, pacing.revealDelayMs, signature, roundKey, milestone, tier, kind]);

  if (!motion) return null;
  return (
    <div className="duel-score-awards" ref={layer} aria-hidden="true" data-tier={tier}>
      {kind && tier >= 3 && <i className="match-milestone-edge" />}
      <div className="duel-answer-burst" data-streak={milestone || undefined}>
        <i className="duel-answer-burst__outline" />
        <i className="duel-answer-burst__edge" /><i className="duel-answer-burst__edge" />
        {[0, 1, 2, 3].map(corner => <b key={corner} className="duel-answer-burst__spark" data-corner={corner} />)}
      </div>
      {awards.filter(award => award.points > 0).map(award => (
        <div key={award.userId} data-award-player={award.userId} data-award-points={award.points} data-tone={award.tone}>
          <span className="duel-score-flight duel-score-flight--points">+{award.points}</span>
          {Array.from({ length: 3 }, (_, index) => <i key={index} className="duel-score-flight duel-score-flight--spark" />)}
          <div className="duel-score-impact">
            <i className="duel-score-impact__glow" />
            <i className="duel-score-impact__ring" /><i className="duel-score-impact__ring" />
            {Array.from({ length: award.tone === 'you' ? 6 : 4 }, (_, index) => <b key={index} data-ray />)}
          </div>
        </div>
      ))}
      {kind && <div className="match-streak-celebration" data-tier={tier} data-streak={milestone ? streak : undefined} data-kind={kind}>
        <i className="match-streak-celebration__aura" />
        {tier >= 2 && <img className="match-streak-celebration__fire" src="/art/effects/leader-fire.webp" alt="" width="384" height="384" />}
        <svg className="match-streak-celebration__crest" viewBox="0 0 400 190" fill="none" aria-hidden="true">
          <path d="m12 62 102 25-28 14 48 34-72-24 17-14Zm376 0L286 87l28 14-48 34 72-24-17-14Z" fill="currentColor" opacity=".75" />
          <path d="m32 48 80 20M10 118l98 35m260-105-80 20m102 50-98 35M156 152l44 27 44-27" stroke="currentColor" strokeWidth="2" />
          <path d="m154 39 46-23 46 23M200 0v8m0 176v6" stroke="currentColor" strokeWidth="3" />
        </svg>
        <i className="match-streak-celebration__ring" /><i className="match-streak-celebration__ring" />
        <div className="match-streak-celebration__rays">
          {Array.from({ length: tier >= 3 ? 12 : tier === 2 ? 10 : 8 }, (_, index) => <b key={index} data-ray />)}
        </div>
        <div className="match-streak-celebration__core">
          {kind === 'streak' ? <>
            <img className="match-streak-celebration__flame" src="/art/effects/streak-flame.svg" alt="" width="96" height="128" />
            <strong>{streak}</strong>
          </> : kind === 'perfect' ? <CheckIcon size={72} /> : <CrownIcon size={72} />}
          <span className="match-streak-celebration__title">{t(kind === 'streak' ? `matchEnergy.tier${tier}` : `matchEnergy.${kind}`)}</span>
          {kind === 'streak' && tier > 1 && <small>{t('matchGameplay.streak', { count: streak })}</small>}
        </div>
      </div>}
    </div>
  );
}
