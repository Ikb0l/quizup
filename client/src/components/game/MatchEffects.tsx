import { gameSounds } from '../../lib/audio/useSoundEffects';
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchState, useMatchSessionStore } from '../../hooks/useMatchSession';
import { useSettingsStore } from '../../stores/settingsStore';
import { createRevealMotion } from '../../lib/gameplay/revealMotion';
import { animateAnswerBurst, animatePortraits, animateRailGain } from '../../lib/gameplay/matchBarMotion';
import { selectFeedbackEvent } from '../../lib/gameplay/feedbackEvents';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { normalizeFeedbackSnapshot, feedbackTiming } from '../../lib/gameplay/matchFeedback';
import { animateFeedbackAccents, animateFeedbackHeadline, fadeBehindFeedback } from '../../lib/gameplay/feedbackAnimation';
import { FeedbackHeadline, ScoreFlight, type FeedbackText } from './MatchFeedbackView';
import { animateScoreDeposit, animateScoreFlight } from '../../lib/gameplay/scoreDepositMotion';
import { measureMoment } from '../../lib/gameplay/matchMomentMotion';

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
  const pacing = useMatchState((state) => state.matchPacing);
  const started = useMatchState((state) => state.questionStartServerMs);
  const offset = useMatchState((state) => state.serverTimeOffsetMs);
  const limit = useMatchState((state) => state.timeLimitMs);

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

/** A flying award deposits into the visual counter; server totals remain authoritative. */
export function ScoreAwards({ awards }: { awards: ScoreAward[] }) {
  const { t } = useTranslation();
  const motion = useMatchMotion();
  const layer = useRef<HTMLDivElement>(null);
  const pacing = useMatchState((state) => state.matchPacing);
  const roundKey = useMatchState(state => `${state.matchId}:${state.currentQuestion?.questionNumber}:${state.currentQuestion?.question.id}`);
  const { left, right, practice, saved, isSpectator } = useMatchIdentity();
  const question = useMatchState(state => state.currentQuestion);
  const reveal = useMatchState(state => state.lastReveal);
  const history = useMatchState(state => state.questionHistory);
  const feedbackSignature = JSON.stringify(pacing.feedback);
  const profile = useMemo(() => normalizeFeedbackSnapshot(feedbackSignature ? JSON.parse(feedbackSignature) : undefined), [feedbackSignature]);
  const receivedAt = useRef(0);
  const getMatch = useMatchSessionStore().getState;
  const moment = useMemo(() => !isSpectator ? selectFeedbackEvent(question, reveal, left?.userId,
    practice || saved ? undefined : right?.userId, history, profile) : null,
  [isSpectator, question, reveal, left?.userId, right?.userId, practice, saved, history, profile]);
  const text: FeedbackText = (key, values) => t('matchFeedback.' + key, values);
  const enabled = motion && profile.intensity !== 'off';

  const signature = awards.map((award) => `${award.userId}:${award.points}`).join('|');
  const milestone = moment?.kind === 'streak';
  const tier = moment?.tier ?? 0;
  const kind = moment?.kind;

  useLayoutEffect(() => {
    // Sample the session clock when this reveal starts. Saved-state polls can
    // refine its offset while effects run; that must not tear down an already
    // presented reveal (which correctly cannot be replayed).
    const clockOffset = getMatch().serverTimeOffsetMs;
    if (!receivedAt.current) receivedAt.current = Date.now();
    const root = layer.current?.closest('.duel');
    const answer = root?.querySelector('.duel-answer--correct');
    if (!enabled || document.hidden || reveal?.authoritativeSnapshot) { rememberReveal(roundKey); return; }
    if (!root || !answer || !layer.current || presentedReveals.has(roundKey)) return;
    const remainingAtStart = Math.max(0, reveal?.revealEndsAtMs != null ? reveal.revealEndsAtMs - (Date.now() - (clockOffset || 0)) : pacing.revealDelayMs - (Date.now() - receivedAt.current));
    const budget = Math.max(0, Math.min(1300, remainingAtStart));
    if (!budget || typeof answer.animate !== 'function') { rememberReveal(roundKey); return; }
    const timeline = createRevealMotion(budget);
    const headlineAnimations: Animation[] = [];
    const { play, burst } = timeline;
    const compact = budget < 420;
    // Award the points first; the large headline then gets its own clear space.
    const landing = compact ? 0 : Math.min(960, budget * .76);
    const punch = Math.min(340, budget - landing);
    const counters: (() => void)[] = [];
    const soundTimers: ReturnType<typeof setTimeout>[] = [];
    const counterNodes = new Map<string, { node: HTMLElement; before: number; total: number }>();
    // Seed before first paint, then start the count when the flying award lands.
    if (!compact && profile.pointTrails) root.querySelectorAll<HTMLElement>('[data-score-player]').forEach(player => {
      const award = [...layer.current!.querySelectorAll<HTMLElement>('[data-award-player]')].find(item => item.dataset.awardPlayer === player.dataset.scorePlayer);
      const points = Number(award?.dataset.awardPoints);
      const node = player.querySelector<HTMLElement>('[data-score-total]');
      if (!award || !node || !(points > 0)) return;
      const total = Number(node.dataset.scoreTotal), before = Math.max(0, total - points);
      node.textContent = String(before);
      counterNodes.set(award.dataset.awardPlayer!, { node, before, total });
    });
    const restoreCounters = () => { soundTimers.forEach(clearTimeout); try { gameSounds.stopScoreDeposits(); } catch { /* Optional audio. */ } counters.forEach(cancel => cancel()); counterNodes.forEach(({ node, total }) => { node.textContent = String(total); }); };
    // Let the confirmed answers paint before measuring them. Starting in the
    // next frame avoids forcing that first layout and all FX setup into one task.
    // StrictMode's first setup can still be cancelled before claiming the reveal.
    const present = () => {
      if (presentedReveals.has(roundKey) || !layer.current || document.hidden) { restoreCounters(); return; }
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
      const celebration = layer.current.querySelector<HTMLElement>('.feedback-headline-layer');
      const anchor = celebration ? measureMoment(root, bounds) : null;
      const arenaBounds = root.querySelector('.duel-question-layout')?.getBoundingClientRect();
      const placement = anchor && celebration ? {
        ...anchor,
        x: anchor.side && arenaBounds ? arenaBounds.left + arenaBounds.width / 2 : bounds.left + bounds.width / 2,
        y: Math.max(bounds.top + 180, (Math.max(bounds.top, 0) + Math.min(bounds.bottom, window.innerHeight)) / 2),
        width: Math.min(480, (anchor.side && arenaBounds ? arenaBounds.width : bounds.width) - 24),
        height: Math.min(320, Math.max(140, Math.min(bounds.height, window.innerHeight) * .4)),
        side: false,
      } : null;
      const startY = Math.max(bounds.top + 48, Math.min(Math.min(bounds.bottom, window.innerHeight) - 48, origin.y + origin.height / 2));
      const moment = root.querySelector('.match-round-moment[data-moment]');
      const ownCorrect = players[0]?.querySelector<HTMLElement>('.duel-portrait')?.dataset.result === 'correct';
      if (profile.bursts) animateAnswerBurst(layer.current.querySelector('.duel-answer-burst'), origin, bounds, timeline, ownCorrect);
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
      if (profile.bursts) answer.querySelectorAll('.duel-answer__sparkles i').forEach((spark, index) => {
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
        const counter = counterNodes.get(group.dataset.awardPlayer || '');
        if (!target || target.bottom < 0 || target.top > window.innerHeight || target.right < 0 || target.left > window.innerWidth) {
          if (counter) counter.node.textContent = String(counter.total);
          return;
        }
        const own = group.dataset.tone === 'you';
        const startX = Math.max(bounds.left + 58, Math.min(bounds.right - 58, origin.x + origin.width * (destinations.length > 1 ? own ? .32 : .76 : .5)));
        const x = target.x + target.width / 2;
        const y = target.y + target.height / 2;
        const dx = x - startX, dy = y - startY;
        const impact = group.querySelector<HTMLElement>('.duel-score-impact');
        if (impact) { impact.style.left = `${x - bounds.left}px`; impact.style.top = `${y - bounds.top}px`; }
        if (!compact) {
          const deposits = animateScoreFlight(group, { x: startX - bounds.left, y: startY - bounds.top }, { x: dx, y: dy }, landing, own, play);
          if (own && profile.sound && profile.soundGain > 0) deposits.forEach((deposit, index) => {
            soundTimers.push(setTimeout(() => { if (!document.hidden) { try { gameSounds.onScoreDeposit(index, profile.soundGain); } catch { /* Optional audio cannot affect scores. */ } } }, deposit.landingMs));
          });
          if (counter) counters.push(animateScoreDeposit(counter.node, counter.before, counter.total, deposits, Math.min(160, punch)));
          deposits.slice(0, -1).forEach(deposit => play(score, [
            { transform: 'scale(1)' }, { transform: 'scale(1.2)', offset: .3 }, { transform: 'scale(1)' },
          ], Math.min(150, punch), deposit.landingMs));
        }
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
      const remainingMs = Math.max(0, reveal?.revealEndsAtMs != null
        ? reveal.revealEndsAtMs - (Date.now() - (clockOffset || 0)) : pacing.revealDelayMs - (Date.now() - receivedAt.current));
      if (celebration && placement && placement.height >= 78 && feedbackTiming(remainingMs, profile).full) {
        celebration.style.left = `${placement.x - bounds.left}px`;
        celebration.style.top = `${placement.y - bounds.top}px`;
        celebration.style.width = `${placement.width}px`;
        celebration.style.height = `${placement.height}px`;
        const animation = animateFeedbackHeadline(celebration, remainingMs, profile);
        if (animation) headlineAnimations.push(animation);
        headlineAnimations.push(...animateFeedbackAccents(celebration, remainingMs, profile));
        const backdrop = layer.current.querySelector('.feedback-celebration-backdrop');
        if (backdrop) {
          const timing = feedbackTiming(remainingMs, profile);
          headlineAnimations.push(backdrop.animate([{ opacity: 0 }, { opacity: 1, offset: timing.entranceMs / timing.durationMs },
            { opacity: 1, offset: (timing.entranceMs + timing.holdMs) / timing.durationMs }, { opacity: 0 }],
            { duration: timing.durationMs, delay: timing.leadInMs }));
        }
        if (!placement.side) root.querySelectorAll('.duel-question-copy, .question-image').forEach(node => {
          const fade = fadeBehindFeedback(node, remainingMs, profile);
          if (fade) headlineAnimations.push(fade);
        });
      }
    };
    let frame = 0;
    const cancel = () => { cancelAnimationFrame(frame); rememberReveal(roundKey); timeline.cancel(); restoreCounters(); headlineAnimations.forEach(animation => animation.cancel()); };
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      try { present(); } catch { cancel(); } // Optional motion must never leave a stale score.
    }); });
    root.addEventListener('scroll', cancel, { passive: true, capture: true });
    window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      cancelAnimationFrame(frame);
      timeline.cancel();
      restoreCounters();
      headlineAnimations.forEach(animation => animation.cancel());
      root.removeEventListener('scroll', cancel, true);
      window.removeEventListener('resize', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [enabled, pacing.revealEffectsMs, pacing.revealDelayMs, signature, roundKey, milestone, tier, kind, profile, reveal?.authoritativeSnapshot, reveal?.revealEndsAtMs, getMatch]);

  if (!enabled) return null;
  return (
    <div className="duel-score-awards" ref={layer} aria-hidden="true" data-tier={tier}>
      {profile.bursts && kind && tier >= 3 && <i className="match-milestone-edge" />}
      {profile.bursts && <div className="duel-answer-burst" data-streak={milestone || undefined}>
        <i className="duel-answer-burst__outline" />
        <i className="duel-answer-burst__edge" /><i className="duel-answer-burst__edge" />
        {[0, 1, 2, 3].map(corner => <b key={corner} className="duel-answer-burst__spark" data-corner={corner} />)}
      </div>}
      {profile.pointTrails && awards.filter(award => award.points > 0).map(award => (
        <div key={award.userId} data-award-player={award.userId} data-award-points={award.points} data-tone={award.tone}>
          <ScoreFlight points={award.points} breakdown={profile.scoreBreakdown ? reveal?.playerResults[award.userId]?.scoreBreakdown : undefined} />
          <div className="duel-score-impact">
            <i className="duel-score-impact__glow" />
            <i className="duel-score-impact__ring" /><i className="duel-score-impact__ring" />
            {Array.from({ length: award.tone === 'you' ? 6 : 4 }, (_, index) => <b key={index} data-ray />)}
          </div>
        </div>
      ))}
      {moment && (reveal?.revealEndsAtMs != null || feedbackTiming(pacing.revealDelayMs, profile).full) && <><i className="feedback-celebration-backdrop" /><div className="feedback-headline-layer">
        <FeedbackHeadline event={moment} profile={profile} text={text} />
      </div></>}
    </div>
  );
}
