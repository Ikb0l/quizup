import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSavedChallengeStore } from '../../stores/savedChallengeStore';
import type { SavedChallenge } from '../../shared/types/savedChallenge';
import { savedChallengeOpponent } from '../../lib/saved-challenges';
import { savedMatchPacing, savedMatchSession } from '../../lib/gameplay/savedMatchSession';
import { savedMatchReview } from '../../lib/gameplay/savedMatchReview';
import { gameSounds } from '../../lib/audio';
import { normalizeFeedbackSnapshot, closeFinishMargin, feedbackRevealWindow } from '../../lib/gameplay/matchFeedback';
import { isStreakMilestone, streakTier } from '../../lib/gameplay/streakMilestones';
import { MatchSessionProvider } from '../game/MatchSession';
import { MatchShell } from '../game/MatchUI';
import { MatchPlayScreen } from '../../screens/game/GameScreens';
import { MatchResultStage } from '../game/MatchResultStage';
import { MatchCelebration } from '../game/MatchCelebration';
import { ReviewAnswersModal } from '../ui/ReviewAnswersModal';
import { ShieldIcon } from '../ui/Icons';
import '../../styles/saved-match.css';

type Prelude = { countdownStart: number; countdownEnd: number; roundEnd: number; number: number };

/** Saved RPCs drive the same match views as live friend/ranked play. All timed
 * decoration precedes start/next; it can never consume a question's answer time. */
export function SavedChallengeMatch({ challenge, now, onLeave, onOpenHub, onCancel, onRetry, media, notice, paused, onRematch, rematching }: {
  challenge: SavedChallenge; now: number; onLeave: () => void; onOpenHub: () => void; onCancel?: () => void;
  onRetry: () => Promise<unknown>; media: ReactNode; notice: ReactNode; paused: boolean; onRematch: () => Promise<void>; rematching: boolean;
}) {
  const { t } = useTranslation();
  const store = useSavedChallengeStore();
  const pacing = savedMatchPacing(challenge);
  const attempt = challenge.myAttempt;
  const [online, setOnline] = useState(() => navigator.onLine);
  const [prelude, setPrelude] = useState<Prelude | undefined>(() => attempt.status === 'not_started' ? {
    countdownStart: now, countdownEnd: now + pacing.countdownSeconds * 1000,
    roundEnd: now + pacing.countdownSeconds * 1000 + pacing.roundIntroMs, number: 1,
  } : undefined);
  const [finalRevealUntil, setFinalRevealUntil] = useState<number | null>(() => attempt.status === 'completed' ? now : null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const latestAward = attempt.reveal || attempt.review?.at(-1);
  const earnedRevealMs = feedbackRevealWindow(pacing.revealDelayMs, pacing.feedback,
    latestAward ? [{ correct: latestAward.correct, scoreGained: latestAward.scoreGained, streak: attempt.streak ?? 0 }] : [], challenge.questionCount);
  // A saved question starts only after next is requested, so this beat never consumes answer time.
  const revealUntil = attempt.reveal ? attempt.reveal.nextAvailableAtMs - pacing.revealDelayMs + earnedRevealMs : finalRevealUntil ?? now + earnedRevealMs;

  const requested = useRef('');
  const [recovered] = useState(() => attempt.phase === 'reveal' ? attempt.questionNumber : null);
  const [openedComplete] = useState(() => attempt.status === 'completed');
  const sounded = useRef(new Set<string>());
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  // Keep the final authoritative answer visible before showing the outcome.
  if (attempt.status === 'completed' && finalRevealUntil === null) setFinalRevealUntil(now + earnedRevealMs);
  const finalReveal = attempt.status === 'completed' && (finalRevealUntil === null || now < finalRevealUntil) && !!attempt.review?.length;
  const finished = attempt.status === 'completed' && !finalReveal;
  // Saved rounds keep the global live game store idle. Mark only the timed
  // view as busy so invitations can wait without obscuring its controls.
  useLayoutEffect(() => {
    if (finished) return;
    useSavedChallengeStore.setState({ playingId: challenge.id });
    return () => {
      if (useSavedChallengeStore.getState().playingId === challenge.id) {
        useSavedChallengeStore.setState({ playingId: null });
      }
    };
  }, [challenge.id, finished]);
  if (online && !document.hidden && !paused && !store.busy && !store.error && attempt.status === 'in_progress' && attempt.reveal && now >= revealUntil
    && (!prelude || prelude.number !== attempt.reveal.questionNumber + 1)) {
    setPrelude({ countdownStart: now, countdownEnd: now, roundEnd: now + pacing.roundIntroMs, number: attempt.reveal.questionNumber + 1 });
  }
  useEffect(() => {
    if (!online || document.hidden || paused || store.busy || store.error) return;
    if (attempt.status === 'not_started' && prelude && now >= prelude.roundEnd && requested.current !== 'start') {
      requested.current = 'start';
      void store.act('start', challenge.id).then(result => { if (!result) requested.current = ''; });
    } else if (attempt.status === 'in_progress' && attempt.reveal && now >= revealUntil) {
      const number = attempt.reveal.questionNumber;
      const key = 'next:' + number;
      if (prelude?.number === number + 1 && now >= prelude.roundEnd && requested.current !== key) {
        requested.current = key;
        void store.act('next', challenge.id, { questionNumber: number }).then(result => { if (!result) requested.current = ''; });
      }
    }
  }, [online, paused, store, attempt, prelude, now, challenge.id, pacing.roundIntroMs, revealUntil]);
  const answer = useCallback(async (index: number) => {
    const request = useSavedChallengeStore.getState().answer(challenge.id, attempt.questionNumber, index);
    try { gameSounds.onAnswerSelect(); } catch { /* Optional feedback cannot interrupt saving. */ }
    await request;
  }, [challenge.id, attempt.questionNumber]);
  const pending = store.pendingAnswers[challenge.id];
  const currentPrelude = attempt.status === 'not_started' || (attempt.phase === 'reveal' && prelude?.number === attempt.questionNumber + 1) ? prelude : undefined;
  const session = savedMatchSession(challenge, { now, offset: store.clockOffsetMs, online,
    selected: pending?.answerIndex ?? null, pending: !!pending, error: store.error,
    onAnswer: answer, onLeave, prelude: currentPrelude, completedReveal: !!finalReveal, revealEndsAtMs: revealUntil,
    recoveredReveal: recovered === attempt.reveal?.questionNumber,
  });
  session.notice = <>{notice}{!online && <p className="saved-match-connection" role="status">{t('savedChallenges.errors.offline')}</p>}
    {pending && !store.busy && <button className="duel-button duel-button--secondary duel-button--wide" disabled={!online}
      onClick={() => void store.retryAnswer(challenge.id)}>{t('savedChallenges.retryAnswer')}</button>}
    {store.error && !pending && <button className="duel-button duel-button--secondary duel-button--wide" disabled={!online || !!store.busy}
      onClick={() => { requested.current = ''; void onRetry(); }}>{t('common.retry')}</button>}</>;
  const me = challenge.myRole === 'creator' ? challenge.creator : challenge.recipient;
  const peer = savedChallengeOpponent(challenge);
  const final = challenge.status === 'completed' && !!challenge.result;
  const winner = final && challenge.result?.winnerId === me.id;
  const draw = final && challenge.result?.draw;
  useEffect(() => {
    const phase = finished ? 'ended' : session.phase;
    const questionNumber = session.roundIntro?.questionNumber || session.currentQuestion?.questionNumber || 0;
    const key = phase + ':' + questionNumber;
    const roundKey = `${session.matchId}:round:${questionNumber}`;
    if (sounded.current.has(key)) return;
    sounded.current.add(key);
    if (document.hidden || openedComplete || (phase === 'reveal' && session.lastReveal?.authoritativeSnapshot)) return;
    try {
      if (phase === 'countdown') gameSounds.onCountdown();
      else if (phase === 'round_intro') {
        if (session.roundIntro?.lastQuestionOfStage) gameSounds.onDecisiveRound(roundKey, false);
        else gameSounds.onRoundIntro(roundKey);
      } else if (phase === 'question') gameSounds.onQuestionReveal(roundKey);
      else if (phase === 'reveal') {
        const result = session.lastReveal?.playerResults[me.id];
        const feedback = normalizeFeedbackSnapshot(pacing.feedback);
        const gain = feedback.sound ? feedback.soundGain : 0;
        if (result?.correct && feedback.streakCelebrations && isStreakMilestone(result.streak, challenge.questionCount, feedback.milestones)) gameSounds.onStreak(streakTier(result.streak, challenge.questionCount, feedback.milestones), gain);
        else if (result?.correct) gameSounds.onAnswerCorrect(gain);
        else if (result?.answerIndex == null) gameSounds.onTimeout(gain);
        else gameSounds.onAnswerWrong(gain);
      } else if (phase === 'ended' && final) {
        if (winner) gameSounds.onVictory(); else if (draw) gameSounds.onDraw(); else gameSounds.onDefeat();
      }
    } catch { /* Audio and haptics never control the saved attempt. */ }
  }, [session, finished, openedComplete, me.id, challenge.questionCount, final, winner, draw, pacing.feedback]);
  const closeMargin = closeFinishMargin([attempt.score, challenge.opponentAttempt.score ?? NaN], final, final,
    normalizeFeedbackSnapshot(pacing.feedback));
  return <MatchSessionProvider value={session}>
    {finished ? <MatchShell title={challenge.topicName} onBack={onLeave}
      className={'duel--results ' + (final ? winner ? 'duel--victory' : draw ? 'duel--draw' : 'duel--defeat' : 'duel--practice-result')}>
      {winner && <MatchCelebration />}
      <div className="duel-result-layout">
        <MatchResultStage title={t(final ? winner ? 'matchUi.youWin' : draw ? 'results.draw' : 'matchUi.wellPlayed' : 'savedChallenges.attemptFinished')}
          headingExtra={closeMargin != null ? <p className="feedback-close-finish">{t('matchFeedback.closeFinish', { count: closeMargin })}</p> : undefined}
          left={{ name: me.displayName, src: me.avatarUrl, score: attempt.score, outcome: final ? draw ? 'draw' : winner ? 'win' : 'loss' : undefined }}
          right={{ name: peer.displayName, src: peer.avatarUrl, score: final ? challenge.opponentAttempt.score : undefined,
            outcome: final ? draw ? 'draw' : winner ? 'loss' : 'win' : undefined,
            detail: !final ? <><ShieldIcon size={16} />{t('savedChallenges.scoreHidden')}</> : undefined }}
          summary={t(final ? 'savedChallenges.finalHint' : 'savedChallenges.sentHint')} />
        <div className="duel-result-followup"><div className="duel-result-actions">
          {final && <button className="duel-button duel-button--rematch duel-button--wide" disabled={rematching || !!store.busy} onClick={() => void onRematch()}>{t('savedChallenges.rematch')}</button>}
          <button className="duel-button duel-button--review duel-button--wide" onClick={() => setReviewOpen(true)}>{t('results.reviewAnswers')}</button>
          <button className="duel-button duel-button--secondary duel-button--wide" onClick={onOpenHub}>{t('savedChallenges.title')}</button>
          {!final && onCancel && <button className="saved-decline" disabled={!!store.busy} onClick={onCancel}>{t('savedChallenges.cancel')}</button>}
        </div></div>
      </div>
    </MatchShell> : <MatchPlayScreen />}
    {attempt.phase === 'media_ready' && media}
    <ReviewAnswersModal isOpen={reviewOpen} onClose={() => setReviewOpen(false)} questionHistory={savedMatchReview(challenge)}
      matchId={'saved-challenge:' + challenge.id} showOpponentAnswers={final} />
  </MatchSessionProvider>;
}
