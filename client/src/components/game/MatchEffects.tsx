import { gameSounds } from '../../lib/audio/useSoundEffects';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchState, useMatchSessionStore } from '../../hooks/useMatchSession';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { streakLength } from '../../lib/gameplay/streakMilestones';
import { createRevealMotion } from '../../lib/gameplay/revealMotion';
import { animateAnswerBurst, animatePortraits, animateRailGain } from '../../lib/gameplay/matchBarMotion';
import { selectFeedbackEvent } from '../../lib/gameplay/feedbackEvents';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { normalizeFeedbackSnapshot, feedbackTiming } from '../../lib/gameplay/matchFeedback';
import { animateFeedbackAccents, animateFeedbackHeadline, celebrationTiming, fadeBehindFeedback } from '../../lib/gameplay/feedbackAnimation';
import { FeedbackHeadline, ScoreFlight, type FeedbackText } from './MatchFeedbackView';
import { animateScoreDeposit, animateScoreFlight } from '../../lib/gameplay/scoreDepositMotion';
import { measureMoment, measureScoreOrigin } from '../../lib/gameplay/matchMomentMotion';

/** A short round cue, never a gameplay phase or an input-blocking overlay. */
export function RoundCue({ current, total }: { current: number; total: number }) {
  const { t } = useTranslation();
  const motion = useMotionEnabled();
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
  const motion = useMotionEnabled();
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
  const connected = useMatchState(state => state.connectionState === 'connected');
  const enabled = connected && motion && profile.intensity !== 'off';

  const signature = awards.map((award) => `${award.userId}:${award.points}:${reveal?.playerResults[award.userId]?.totalScore}`).join('|');
  // A staggered deposit may temporarily reverse the visible order when two
  // people score, even if the same player eventually wins the round. Only
  // interpolate one gain whose entire range keeps the confirmed lead.
  const beforeLeft = left && question?.scores?.[left.userId];
  const beforeRight = right && question?.scores?.[right.userId];
  const canCountUp = !!left && (practice || !!saved || (!!right
    && beforeLeft != null && beforeRight != null
    && (beforeLeft - beforeRight) * (left.score - right.score) > 0
    && awards.filter(award => award.points > 0).length === 1
    && awards.every(award => {
      const before = question?.scores?.[award.userId];
      return before != null && before + award.points === reveal?.playerResults[award.userId]?.totalScore;
    })));
  const milestone = moment?.kind === 'streak';
  const tier = moment?.tier ?? 0;
  const kind = moment?.kind;

  useLayoutEffect(() => {
    // Sample the session clock when this reveal starts. Saved-state polls can
    // refine its offset while effects run; that must not tear down an already
    // presented reveal (which correctly cannot be replayed).
    const { serverTimeOffsetMs: clockOffset, lastReveal } = getMatch();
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
    // The rail fills and deposits share one budget even if trails are off.
    const landing = compact ? 0 : Math.min(960, budget * .76);
    const punch = Math.min(340, budget - landing);
    const counters: (() => void)[] = [];
    const soundTimers: ReturnType<typeof setTimeout>[] = [];
    const counterNodes = new Map<string, { node: HTMLElement; before: number; total: number }>();
    // Seed before first paint, then start the count when the flying award lands.
    if (canCountUp && !compact && profile.pointTrails && !presentedReveals.has(roundKey)) root.querySelectorAll<HTMLElement>('[data-score-player]').forEach(player => {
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
        return { group, player, score, target: score?.getBoundingClientRect() };
      });
      const celebration = layer.current.querySelector<HTMLElement>('.feedback-headline-layer');
      const placement = celebration ? measureMoment(root, bounds) : null;
      const source = measureScoreOrigin(origin, bounds);
      const paired = destinations.length > 1;
      const sideBoard = source && paired && destinations.every(({ target }) => target && target.right < source.x);
      if (profile.bursts) animateAnswerBurst(layer.current.querySelector('.duel-answer-burst'), origin, bounds, timeline);
      animatePortraits(players, timeline, landing, punch);
      play(answer.querySelector('.duel-answer__sheen'), [
        { opacity: 0, transform: 'translateX(-100%)' },
        { opacity: 1, transform: 'translateX(-65%)', offset: .2 },
        { opacity: 1, transform: 'translateX(0)', offset: .82 },
        { opacity: 0, transform: 'translateX(0)' },
      ], 425);
      play(answer.querySelector('.duel-answer__mark'), [
        { transform: 'scale(1)' }, { transform: 'scale(1.28) rotate(6deg)', offset: .45 }, { transform: 'scale(1)' },
      ], 230, Math.min(290, budget * .4));
      // Rails are independent of optional score packets. Start both in this
      // frame even when a player has turned point trails off.
      for (const rail of rails) {
        const ceiling = Math.max(1, Number(rail.getAttribute('aria-valuemax')));
        const after = Number(rail.getAttribute('aria-valuenow'));
        const points = lastReveal?.playerResults[rail.dataset.scoreRail || '']?.scoreGained ?? 0;
        const before = Number(rail.dataset.scoreBefore ?? Math.max(0, after - points));
        if (points <= 0 || after <= before) continue;
        const fraction = (value: number) => Math.max(0, Math.min(1, value / ceiling));
        animateRailGain(rail, fraction(before), fraction(after), timeline, landing + punch * .3, landing, punch,
          !rail.classList.contains('duel-score-rail--opponent') && milestone);
      }
      let chaseLandingMs = 0;
      destinations.forEach(({ group, player, score, target }) => {
        const counter = counterNodes.get(group.dataset.awardPlayer || '');
        const own = group.dataset.tone === 'you';
        if (!source || !target || target.bottom < 0 || target.top > window.innerHeight || target.right < 0 || target.left > window.innerWidth) {
          if (counter) counter.node.textContent = String(counter.total);
          return;
        }
        const { x: startX, y: startY } = source;
        const x = target.x + target.width / 2;
        const y = target.y + target.height / 2;
        const dx = x - startX, dy = y - startY;
        const impact = group.querySelector<HTMLElement>('.duel-score-impact');
        if (impact) { impact.style.left = `${x - bounds.left}px`; impact.style.top = `${y - bounds.top}px`; }
        if (!compact) {
          const branch = !paired ? undefined : sideBoard ? (own ? 'up' : 'down') : (own ? 'left' : 'right');
          const deposits = animateScoreFlight(group, { x: startX - bounds.left, y: startY - bounds.top },
            { x: dx, y: dy }, landing, play, source, branch);
          if (deposits.length) chaseLandingMs = landing;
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
      });
      const remainingMs = Math.max(0, reveal?.revealEndsAtMs != null
        ? reveal.revealEndsAtMs - (Date.now() - (clockOffset || 0)) : pacing.revealDelayMs - (Date.now() - receivedAt.current));
      const timing = celebrationTiming(remainingMs, profile, chaseLandingMs);
      if (celebration && placement && timing.full) {
        celebration.toggleAttribute('data-split', placement.split);
        celebration.style.setProperty('--badge-copy-width', placement.copyWidth + 'px');
        celebration.style.left = `${placement.x - bounds.left}px`;
        celebration.style.top = `${placement.y - bounds.top}px`;
        celebration.style.width = `${placement.width}px`;
        celebration.style.height = `${placement.height}px`;
        const animation = animateFeedbackHeadline(celebration, timing);
        if (animation) headlineAnimations.push(animation);
        headlineAnimations.push(...animateFeedbackAccents(celebration, timing));
        const backdrop = layer.current.querySelector<HTMLElement>('.feedback-celebration-backdrop');
        if (backdrop) {
          backdrop.style.cssText = celebration.style.cssText;
          backdrop.toggleAttribute('data-split', placement.split);
          headlineAnimations.push(backdrop.animate([{ opacity: 0 }, { opacity: 1, offset: timing.entranceMs / timing.durationMs },
            { opacity: 1, offset: (timing.entranceMs + timing.holdMs) / timing.durationMs }, { opacity: 0 }],
            { duration: timing.durationMs, delay: timing.leadInMs }));
        }
        root.querySelectorAll('.duel-question-copy, .question-image').forEach(node => {
          const fade = fadeBehindFeedback(node, timing);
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
  }, [enabled, practice, canCountUp, pacing.revealEffectsMs, pacing.revealDelayMs, signature, roundKey, milestone, tier, kind, profile, reveal?.authoritativeSnapshot, reveal?.revealEndsAtMs, getMatch]);

  if (!enabled) return null;
  return (
    <div className="duel-score-awards" ref={layer} aria-hidden="true" data-tier={tier}>
      {profile.bursts && kind && tier >= 3 && <i className="match-milestone-edge" />}
      {profile.bursts && <div className="duel-answer-burst" data-streak={milestone || undefined}>
        <i className="duel-answer-burst__outline" />
        {[0, 1, 2].map(corner => <b key={corner} className="duel-answer-burst__spark" data-corner={corner} />)}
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
        <FeedbackHeadline event={moment} profile={profile} text={text}
          perfect={moment.kind === 'streak' && moment.count === streakLength(question)} />
      </div></>}
    </div>
  );
}
