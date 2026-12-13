import { playerErrorText } from '../../lib/player-feedback';
import { SeasonMatchResultCard } from '../../components/seasons/SeasonMatchStatus';
import { RankPromotion } from '../../components/competition/RankPromotion';
import { openSeasonRoute } from '../../lib/seasons/presentation';
import { useMatchState } from '../../hooks/useMatchSession';
import { useRankedConduct, formatConductTime } from '../../hooks/useRankedConduct';
import { ProgressionReceiptCard } from '../../components/progression/ProgressionReceipt';
import { MatchCelebration } from '../../components/game/MatchCelebration';
import { MatchIntroduction } from '../../components/game/MatchIntroduction';
import { MatchResultStage } from '../../components/game/MatchResultStage';
import { MatchRatingLabel } from '../../components/game/MatchRatingLabel';
import { MatchFeedbackPanel } from '../../components/game/MatchFeedbackPanel';
import { MatchRoundStatus } from '../../components/game/MatchRoundFeedback';
import { ReadingDial } from '../../components/game/MatchTimerDial';
import { ScoreAwards, type ScoreAward } from '../../components/game/MatchEffects';
import { warmMatchArtwork } from '../../lib/gameplay/revealMotion';
import { normalizeFeedbackSnapshot, closeFinishMargin } from '../../lib/gameplay/matchFeedback';
import { resultHighlight } from '../../lib/gameplay/matchMoments';
import { matchErrorCopy } from '../../lib/gameplay/matchError';
import { useAnswerWarning } from '../../hooks/useAnswerWarning';
import { useDeadlinePassed } from '../../hooks/useDeadlinePassed';
import { useMatchEntranceMotion, useMatchIdentity, useQuestionClock } from '../../hooks/useMatchPresentation';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useGameStore, type MmrChange } from '../../stores/gameStore';
import { useReportStore } from '../../stores/reportStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { ReviewAnswersModal } from '../../components/ui/ReviewAnswersModal';
import { ArrowLeftIcon, BoltIcon, PlayIcon, XIcon } from '../../components/ui/Icons';
import { TopicArtwork } from '../../components/discovery/DiscoveryUI';
import '../../styles/match-sequence.css';
import '../../styles/match-results.css';
import '../../styles/match-enhancements.css';
import {
  MatchAnswers,
  MatchScoreboard,
  MatchShell,
  QuestionContent,
} from '../../components/game/MatchUI';

// Load the match once. Separate lazy wrappers suspend on each phase's first
// render even when their shared module is cached, flashing the app loader.
export function GameScreen(props: ComponentProps<typeof ResultsScreen>) {
  const phase = useMatchState(state => state.phase);
  switch (phase) {
    case 'joining_rematch':
    case 'matched':
    case 'countdown':
    case 'round_intro':
    case 'question':
    case 'reveal': return <MatchPlayScreen />;
    case 'ended': return <ResultsScreen {...props} />;
    case 'error': return <ErrorScreen onChooseOpponent={props.onChooseOpponent} />;
    default: return null;
  }
}

/** Live and saved matches select their view from the same session snapshot.
 * Keep this below the provider: selecting a new screen from incoming props can
 * mount it with the previous session's question and restart its entry effects. */
export function MatchPlayScreen() {
  const phase = useMatchState(state => state.phase);
  const countdown = useMatchState(state => state.countdown);
  const practice = useMatchState(state => state.matchMode === 'practice');
  switch (phase) {
    case 'joining_rematch': return <MatchIntroduction />;
    case 'matched': return practice ? <MatchIntroduction /> : null;
    case 'countdown': return <MatchIntroduction countdown={countdown} />;
    case 'round_intro': return <RoundIntroScreen />;
    case 'question':
    case 'reveal': return <QuestionScreen />;
    default: return null;
  }
}

function mmrChange(change?: MmrChange, scope?: 'learning' | 'topic' | 'global'): number | null {
  if (!change) return null;
  if (scope === 'learning') return null;
  if (scope === 'topic') return change.change;
  return (
    change.globalChange ??
    change.change ??
    (change.globalNewMmr != null && change.globalOldMmr != null
      ? change.globalNewMmr - change.globalOldMmr
      : change.newMmr - change.oldMmr)
  );
}

export function CountdownScreen() {
  const countdown = useMatchState((state) => state.countdown);
  return <MatchIntroduction countdown={countdown} />;
}

export function RoundIntroScreen() {
  const { t } = useTranslation();
  const round = useMatchState(state => state.roundIntro);
  const mediaPreflight = useMatchState(state => state.mediaPreflight);
  const leave = useMatchState(state => state.openLeavePrompt);
  const { topic } = useMatchIdentity();
  if (!round) return <RoundLoadingScreen />;
  const overtimeOpening = round.stage === 'overtime' && round.blockQuestionNumber === 1;
  const finalRegulation = round.stage === 'regulation' && round.lastQuestionOfStage;
  const decisive = overtimeOpening ? 'overtime' : finalRegulation ? 'final' : undefined;
  return <MatchShell title={topic?.name || t('matchUi.liveMatch')} onBack={leave} backLabel={t('game.leave')} className="duel-live duel--round-intro">
    <MatchScoreboard finalScores={round.scores} />
    <div className="match-round-content" key={round.questionNumber} role="status" data-decisive={decisive} data-recovered={round.authoritativeSnapshot || undefined}>
      {decisive && <i className="match-round-impact" aria-hidden="true"><i /><i /><i /></i>}
      {topic && <TopicArtwork topic={topic} className="match-round-topic-art" priority="high" />}
      {topic && <span className="match-round-content__topic">{topic.name}</span>}
      <h1>{t(overtimeOpening ? 'matchSequence.overtime' : finalRegulation ? 'matchSequence.finalQuestion' : 'matchSequence.round', { number: overtimeOpening ? round.overtimeBlock : round.questionNumber })}</h1>
      <span className="match-round-content__count">{round.stage === 'overtime'
        ? t('matchSequence.overtimeQuestion', { block: round.overtimeBlock, number: round.blockQuestionNumber, total: round.blockLength })
        : t('matchSequence.roundOf', { number: round.questionNumber, total: round.totalQuestions })}</span>
      {overtimeOpening && <p className="match-round-content__rule">{t('matchSequence.overtimeRule', { count: round.blockLength })}</p>}
      {mediaPreflight?.questionNumber === round.questionNumber && <p>{t('matchSequence.preparingImage')}</p>}
      <div className="feedback-intro-summary"><MatchFeedbackPanel /></div>
    </div>
  </MatchShell>;
}

function RankedAfkWarning() {
  const { t } = useTranslation();
  const show = useMatchState(state => !state.isSpectator && state.connectionState === 'connected'
    && state.matchConduct?.matchId === state.matchId && state.matchConduct?.rated && state.matchConduct.afkWarning);
  return show ? <div className="ranked-afk-warning" data-feedback="warning" role="alert">{t('rankedConduct.afkWarning')}</div> : null;
}

export function QuestionScreen() {
  const { t } = useTranslation();
  useEffect(warmMatchArtwork, []);
  const {
    phase,
    currentQuestion,
    lastReveal,
    pendingQuestion,
    consumePendingQuestion,
    selectedAnswer,
    answerSubmitted,
    submitAnswer,
    connectionState,
    openLeavePrompt,
    error,
    timeLimitMs,
  } = useMatchState(useShallow(state => ({
    phase: state.phase,
    currentQuestion: state.currentQuestion,
    lastReveal: state.lastReveal,
    pendingQuestion: state.pendingQuestion,
    consumePendingQuestion: state.consumePendingQuestion,
    selectedAnswer: state.selectedAnswer,
    answerSubmitted: state.answerSubmitted,
    submitAnswer: state.submitAnswer,
    connectionState: state.connectionState,
    openLeavePrompt: state.openLeavePrompt,
    error: state.error,
    timeLimitMs: state.timeLimitMs,
  })));
  const { isSpectator, topic, left, right, practice, saved } = useMatchIdentity();
  const showTimer = useSettingsStore(state => state.settings.showTimer);
  const revealing = phase === 'reveal';
  // The next server question interrupts decorative effects without waiting.
  useEffect(() => {
    if (revealing && pendingQuestion) consumePendingQuestion();
  }, [revealing, pendingQuestion, consumePendingQuestion]);
  const { seconds, reading, answersReady, readSeconds, optionsEntering, deadlineMs, readStartMs, answerStartMs } = useQuestionClock(!revealing);
  const confirmed = Boolean(left?.hasAnswered || (left && currentQuestion?.answeredBy?.[left.userId]));
  const expired = seconds <= 0;
  useAnswerWarning(seconds, answersReady && !revealing, showTimer && !isSpectator && !answerSubmitted && !confirmed && connectionState === 'connected');
  const handleAnswer = useCallback((index: number) => { void submitAnswer(index); }, [submitAnswer]);
  const feedback = useMemo(() => (
    <>
    <MatchRoundStatus
      submitted={answerSubmitted}
      confirmed={confirmed}
      expired={expired}
      connected={connectionState === 'connected'}
      failed={Boolean(error && !answerSubmitted)}
    /><MatchFeedbackPanel />
    </>
  ), [answerSubmitted, confirmed, expired, connectionState, error]);
  const reveal = revealing && lastReveal?.questionNumber === currentQuestion?.questionNumber ? lastReveal : null;
  const mine = left && reveal ? reveal.playerResults[left.userId] : undefined;
  const theirs = !saved && right && reveal ? reveal.playerResults[right.userId] : undefined;
  const awards = useMemo(() => {
    const items: ScoreAward[] = [];
    if (reveal && !reveal.authoritativeSnapshot) {
      if (left && mine) items.push({ userId: left.userId, points: mine.scoreGained, tone: 'you' });
      if (!practice && right && theirs) items.push({ userId: right.userId, points: theirs.scoreGained, tone: 'opponent' });
    }
    return items;
  }, [reveal, left, right, mine, theirs, practice]);
  // A recovered saved session can publish its matching reveal after rendering.
  if (!currentQuestion || (revealing && !reveal)) return <RoundLoadingScreen />;
  const locked = answerSubmitted || confirmed || !answersReady || expired || connectionState !== 'connected' || isSpectator;
  return (
    <MatchShell
      title={topic?.name || t('matchUi.liveMatch')}
      onBack={openLeavePrompt}
      backLabel={t('game.leave')}
      className={revealing ? "duel-live duel--reveal" : "duel-live duel--question"}
      reading={!revealing && !answersReady}
    >
      <MatchScoreboard
        awards={awards}
        seconds={!revealing && showTimer && answersReady ? seconds : undefined}
        timerDeadlineMs={!revealing && showTimer && answersReady ? deadlineMs ?? undefined : undefined}
        timeLimitMs={timeLimitMs}
        waiting={!revealing && (answerSubmitted || confirmed)}
        showAnswered={!revealing && answersReady}
      />
      <RankedAfkWarning />
      <QuestionContent
        key={`${currentQuestion.questionNumber}:${currentQuestion.question.id}`}
        text={currentQuestion.question.text}
        passage={currentQuestion.question.passage} image={currentQuestion.question.image}
      >
        {revealing || answersReady ? <MatchAnswers
          showScores
          entering={!revealing && !currentQuestion.authoritativeSnapshot && optionsEntering}
          options={currentQuestion.question.options}
          selected={isSpectator ? null : revealing ? (mine?.answerIndex ?? null) : selectedAnswer}
          correct={reveal?.correctIndex}
          opponentSelected={revealing && !practice ? theirs?.answerIndex : undefined}
          locked={revealing || locked}
          waiting={!revealing && answerSubmitted}
          onAnswer={handleAnswer}
          feedback={revealing ? <MatchFeedbackPanel /> : feedback}
        /> : <div className="match-reading-space">
          <div className="match-reading-space__hint" role="status">
            <span className="match-reading-space__clock" aria-hidden="true">
              <svg viewBox="0 0 64 64" fill="none"><circle cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="3" /><ReadingDial readStartMs={readStartMs} answerStartMs={answerStartMs} /></svg>
              <strong key={readSeconds}>{reading ? readSeconds : <BoltIcon size={24} />}</strong>
            </span>
            <span className="match-reading-space__copy"><strong>{t(reading ? 'matchSequence.readQuestion' : 'matchSequence.preparingAnswers')}</strong>{reading && <span>{t('matchSequence.answersIn', { count: readSeconds })}</span>}</span>
          </div>
          <div className="feedback-reading-summary"><MatchFeedbackPanel /></div>
        </div>}
      </QuestionContent>
      {revealing && <ScoreAwards key={`awards:${currentQuestion.questionNumber}:${currentQuestion.question.id}`} awards={awards} />}
    </MatchShell>
  );
}

// Both phases share a component identity so the fitted question and answer DOM
// survives confirmation. Font/resize observers still handle real layout changes.
export const RevealScreen = QuestionScreen;

function RoundLoadingScreen() {
  const { t } = useTranslation();
  const leave = useMatchState(state => state.openLeavePrompt);
  return <MatchShell title={t('matchUi.liveMatch')} onBack={leave} backLabel={t('game.leave')}>
    <MatchScoreboard />
    <div className="duel-empty" role="status"><h1>{t('loading.question')}</h1></div>
  </MatchShell>;
}

export function ResultsScreen({
  onOpenTopic,
  onOpenTournament,
  onOpenRewards,
  onOpenSeason,
  onChooseOpponent,
}: {
  onOpenTopic?: (id: string) => void;
  onOpenTournament?: (id: string) => void;
  onOpenRewards?: () => void;
  onOpenSeason?: (id: string) => void;
  onChooseOpponent?: (topicId: string | undefined, mode: 'ranked' | 'practice') => void;
}) {
  const { t } = useTranslation();
  const entrance = useMatchEntranceMotion();
  const ratingPolicy = useGameStore(state => state.matchRatingPolicy);
  const seasonAdmission = useGameStore(state => state.matchSeason);
  const {
    matchResult,
    matchId,
    playAgain,
    returnToHome,
    questionHistory,
    currentQuestion,
    lastReveal,
    rematchRequested,
    opponentRematchRequested,
    rematchFailed,
    requestRematch,
    connectionState,
    serverTimeOffsetMs,
  } = useGameStore(useShallow(state => ({
    matchResult: state.matchResult,
    matchId: state.matchId,
    playAgain: state.playAgain,
    returnToHome: state.returnToHome,
    questionHistory: state.questionHistory,
    currentQuestion: state.currentQuestion,
    lastReveal: state.lastReveal,
    rematchRequested: state.rematchRequested,
    opponentRematchRequested: state.opponentRematchRequested,
    rematchFailed: state.rematchFailed,
    requestRematch: state.requestRematch,
    connectionState: state.connectionState,
    serverTimeOffsetMs: state.serverTimeOffsetMs,
  })));
  const { user, left, right, topic, practice, isSpectator } = useMatchIdentity();
  const automaticQueueEnabled = useSettingsStore((state) => state.settings.autoQueue);
  const tournamentId = matchResult?.tournamentId;
  const cancelled = matchResult?.outcome === 'cancelled_void';
  const conductRelevant = !practice && !isSpectator && !tournamentId
    && ['forfeit', 'surrender', 'no_show', 'afk', 'all_disconnected'].includes(matchResult?.reason || '');
  const conduct = useRankedConduct(conductRelevant);
  const restricted = conductRelevant && conduct.remainingMs > 0;
  const possibleRestriction = conductRelevant && matchResult?.winnerId !== user?.userId;
  const hasQueue = useGameStore(state => !!state.queueParentCategory);
  const confirmNext = !hasQueue || matchResult?.mode === 'challenge' || matchResult?.mode === 'bot';
  const autoQueue = automaticQueueEnabled && !confirmNext && !tournamentId && !cancelled && !restricted && !possibleRestriction;
  const [showReview, setShowReview] = useState(false);
  useEffect(() => () => {
    const report = useReportStore.getState();
    if (report.target?.kind === 'question' && report.target.matchId === matchId) report.close();
  }, [matchId]);
  const [autoQueueCancelled, setAutoQueueCancelled] = useState(false);
  useEffect(() => {
    if (
      !autoQueue ||
      autoQueueCancelled ||
      !matchResult ||
      showReview ||
      isSpectator ||
      rematchRequested ||
      opponentRematchRequested
    )
      return;
    const timer = window.setTimeout(playAgain, 5000);
    return () => clearTimeout(timer);
  }, [
    autoQueue,
    autoQueueCancelled,
    matchResult,
    showReview,
    isSpectator,
    rematchRequested,
    opponentRematchRequested,
    playAgain,
  ]);
  const incomingFeedback = useGameStore(state => state.matchPacing.feedback);
  const feedback = useMemo(() => normalizeFeedbackSnapshot(incomingFeedback), [incomingFeedback]);
  const canRematch = !tournamentId && !practice && !isSpectator && matchResult?.mode !== 'bot';
  const rematchEligible = canRematch
    && !!matchResult?.rematchAvailable && right?.connected !== false;
  const rematchExpired = useDeadlinePassed(rematchEligible
    ? (matchResult?.rematchExpiresAt || 0) + (serverTimeOffsetMs || 0) : null);
  if (!matchResult) return null;
  const winner = !!user && matchResult.winnerId === user.userId;
  const pending = matchResult.ratingPending || matchResult.outcome === 'result_pending';
  const recovered = !!matchResult.recovered;
  const victory = !practice && !isSpectator && winner && !cancelled && !pending && !recovered;
  const resultText = cancelled
    ? practice ? 'results.practiceCancelled' : 'results.matchCancelled'
    : practice
    ? 'results.practiceComplete'
    : isSpectator
      ? 'results.final'
      : winner
        ? 'matchUi.youWin'
        : matchResult.isDraw
          ? 'results.draw'
          : 'matchUi.wellPlayed';
  const resultLabel = cancelled
    ? t(resultText, practice ? 'Practice could not be completed' : 'Match cancelled')
    : t(resultText);
  const stats = !isSpectator && user ? matchResult.playerStats[user.userId] : undefined;
  const closeMargin = closeFinishMargin(Object.values(matchResult.finalScores), !matchResult.ratingPending && !cancelled && (!matchResult.reason || matchResult.reason === 'completed'), !practice && !isSpectator, feedback);
  const highlight = !isSpectator ? resultHighlight(matchResult, currentQuestion, lastReveal, user?.userId, practice ? undefined : right?.userId) : null;
  const leftChange = left && !practice && !matchResult.ratingPending ? mmrChange(matchResult.mmrChanges[left.userId], ratingPolicy?.mode) : null;
  const rightChange = right && !practice && !matchResult.ratingPending ? mmrChange(matchResult.mmrChanges[right.userId], ratingPolicy?.mode) : null;
  const rematchOpen = rematchEligible && !rematchExpired && !rematchFailed;
  const anotherOpponent = () => {
    if (confirmNext && onChooseOpponent) {
      returnToHome();
      onChooseOpponent(topic?.id, practice ? 'practice' : 'ranked');
    } else playAgain();
  };
  const summary = tournamentId ? 'tournament2026.matchResultHint'
    : practice ? 'matchUi.practiceResultHint'
      : winner ? (rematchOpen ? 'matchUi.victoryHint' : null)
        : matchResult.isDraw ? (rematchOpen ? 'matchUi.drawHint' : null) : 'matchUi.defeatHint';
  const reviewFirst = !practice && !isSpectator && !cancelled && !winner && !matchResult.isDraw;
  const reviewAction = !isSpectator && questionHistory.length > 0 ? (
    <button
      className="duel-button duel-button--review duel-button--wide"
      onClick={() => setShowReview(true)}
    >
      {t('results.reviewAnswers')}
    </button>
  ) : null;
  const back = () => {
    returnToHome();
    if (tournamentId && onOpenTournament) onOpenTournament(tournamentId);
    else if (topic && onOpenTopic) onOpenTopic(topic.id);
  };
  const exploreRewards = () => {
    setAutoQueueCancelled(true);
    returnToHome();
    if (onOpenRewards) onOpenRewards();
    else window.location.hash = '#/progression/rewards';
  };
  return (
    <MatchShell
      title={topic?.name || t('results.final')}
      className={
        'duel--results ' +
        (cancelled
          ? 'duel--cancelled'
          : practice
          ? 'duel--practice-result'
          : isSpectator
            ? 'duel--spectator-result'
            : winner
              ? 'duel--victory'
              : matchResult.isDraw
                ? 'duel--draw'
                : 'duel--defeat')
      }
      onBack={back}
      quiet={!entrance || recovered || pending}
    >
      {victory && feedback.intensity !== 'off' && feedback.bursts && <MatchCelebration />}
      <div className="duel-result-layout">
      <MatchResultStage title={resultLabel}
        headingExtra={<><MatchRatingLabel />{closeMargin != null && <p className="feedback-close-finish">{t('matchFeedback.closeFinish', { count: closeMargin })}</p>}{highlight && <span className="match-result-highlight"><BoltIcon size={16} />{t(`matchEnergy.${highlight}`)}</span>}</>}
        notices={<>
      {matchResult.ratingPending && <p role="status" className="duel-result-reason">{t('progression.ratingPending')}</p>}
      {cancelled && <p className="duel-result-reason">{t('results.cancelledExplanation', 'This contest did not count toward your rating.')}</p>}
      {matchResult.reason === 'media_unavailable' && <p className="duel-result-reason">{t('results.mediaUnavailable')}</p>}
      {matchResult.reason === 'ranked_reset' && <p className="duel-result-reason">{t('results.rankedReset')}</p>}
      {matchResult.rankedAdmissionError && <p className="duel-result-reason">{t(matchResult.rankedAdmissionError.retryable ? 'results.rankedEligibilityUnavailable' : 'results.rankedAdmissionCancelled')}</p>}
      {matchResult.reason === 'tiebreak_required' && <p role="status" className="duel-result-reason">{t('matchSequence.tiebreakRequired')}</p>}
      {restricted && <p role="status" className="duel-result-reason">{t('rankedConduct.restricted', { time: formatConductTime(conduct.remainingMs) })}. {t('rankedConduct.practiceAvailable')}</p>}
      {['forfeit', 'surrender', 'no_show', 'afk'].includes(matchResult.reason || '') && (
        <p className="duel-result-reason">
          {t(
            matchResult.reason === 'surrender'
              ? 'results.matchEndedBySurrender'
              : 'results.matchEndedByForfeit'
          )}
        </p>
      )}
        </>}
        left={{ name: left?.username || (!isSpectator ? user?.displayName : undefined) || t('game.playerOne'),
          src: left?.avatarUrl || (!isSpectator ? user?.photoUrl : undefined),
          score: left ? (matchResult.finalScores[left.userId] ?? 0) : 0,
          outcome: practice || cancelled || isSpectator || pending || recovered ? undefined : matchResult.isDraw ? 'draw' : matchResult.winnerId === left?.userId ? 'win' : 'loss',
          detail: leftChange != null ? `${leftChange >= 0 ? '+' : ''}${leftChange} ${t('results.mmr')}` : practice ? t('results.practiceScore') : undefined,
        }}
        right={practice ? undefined : { name: right?.username || t('game.playerTwo'), src: right?.avatarUrl,
          score: right ? (matchResult.finalScores[right.userId] ?? 0) : 0,
          outcome: cancelled ? undefined : matchResult.isDraw ? 'draw' : matchResult.winnerId === right?.userId ? 'win' : 'loss',
          detail: rightChange != null ? `${rightChange >= 0 ? '+' : ''}${rightChange} ${t('results.mmr')}` : undefined,
        }}
        summary={!isSpectator && !cancelled && summary ? t(summary) : undefined}
      />
      <div className="duel-result-followup">
      {!practice && !isSpectator && !cancelled && !pending && ratingPolicy?.mode === 'global' && matchId && user?.userId &&
        <RankPromotion change={matchResult.mmrChanges[user.userId]} matchId={matchId} ownerId={user.userId} />}
      <div className="duel-result-actions">
        {rematchOpen && (
          <button
            className="duel-button duel-button--rematch duel-button--wide"
            aria-busy={rematchRequested || undefined}
            disabled={rematchRequested || connectionState !== 'connected' || rematchFailed}
            onClick={() => void requestRematch()}
          >
            <PlayIcon size={20} />
            {rematchRequested && (
              <span className="duel-wait-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            )}
            {t(
              rematchRequested
                ? 'matchUi.rematchWaiting'
                : opponentRematchRequested
                  ? 'matchUi.acceptRematch'
                  : 'matchUi.rematch'
            )}
          </button>
        )}
        {reviewFirst && reviewAction}
        {tournamentId ? (
          <button className="duel-button duel-button--another duel-button--wide" onClick={back}>
            {t('tournament2026.returnToEvent', 'Back to tournament')}
          </button>
        ) : (
          !isSpectator && (
            <button className="duel-button duel-button--another duel-button--wide" disabled={restricted} onClick={anotherOpponent}>
              {t(practice ? 'results.playAgain' : 'matchUi.anotherOpponent')}
            </button>
          )
        )}
        {!reviewFirst && reviewAction}
        {canRematch && !rematchOpen && (
          <p role="status" className="duel-result-note">
            {t('matchUi.rematchUnavailable')}
          </p>
        )}
        {autoQueue &&
          !autoQueueCancelled &&
          !isSpectator &&
          !rematchRequested &&
          !opponentRematchRequested && (
            <button className="duel-text-button" onClick={() => setAutoQueueCancelled(true)}>
              {t('matchUi.cancelAutoQueue')}
            </button>
          )}
        {!tournamentId && (
          <button className="duel-button duel-button--back duel-button--wide" onClick={back}>
            <ArrowLeftIcon size={20} />{t(topic ? 'matchUi.backToTopic' : 'common.back')}
          </button>
        )}
      </div>
      {!isSpectator && !practice && <SeasonMatchResultCard matchId={matchId} initial={matchResult.season} admission={seasonAdmission} onOpen={id => { setAutoQueueCancelled(true); returnToHome(); if (onOpenSeason) onOpenSeason(id); else openSeasonRoute(id); }} />}
      {!isSpectator && !cancelled && <ProgressionReceiptCard variant="match" matchId={matchId} onDetailsOpen={() => setAutoQueueCancelled(true)} onExploreRewards={exploreRewards} deferCelebration={recovered || !!pending || !!tournamentId || showReview || rematchRequested || opponentRematchRequested} />}
      {stats && (
        <section className="duel-performance" aria-label={t('results.yourPerformance')}>
          <div>
            <strong>
              {stats.correctAnswers}/{stats.totalAnswers}
            </strong>
            <span>{t('results.correct')}</span>
          </div>
          <div>
            <strong>
              {stats.totalAnswers ? Math.round((stats.correctAnswers / stats.totalAnswers) * 100) : 0}%
            </strong>
            <span>{t('results.accuracy')}</span>
          </div>
          <div>
            <strong>{(stats.averageTime / 1000).toFixed(1)}s</strong>
            <span>{t('results.avgTime')}</span>
          </div>
        </section>
      )}
      {practice && matchResult.practiceSummary && (
        <p className="duel-result-note">
          {t('matchUi.practiceRecord', {
            count: matchResult.practiceSummary.overall.sessionsPlayed,
            score: matchResult.practiceSummary.category.bestScore,
          })}
        </p>
      )}
      </div>
      </div>
      <ReviewAnswersModal
        isOpen={showReview}
        onClose={() => setShowReview(false)}
        questionHistory={questionHistory}
        matchId={isSpectator ? null : matchId}
      />
    </MatchShell>
  );
}

export function ErrorScreen({ onChooseOpponent }: Pick<ComponentProps<typeof ResultsScreen>, 'onChooseOpponent'>) {
  const { t } = useTranslation();
  const { error, returnToHome, startPractice, startSearching, cancelSearching, cancellationPending, joinDirectMatch, lastMatchId, lastMatchToken,
    lastMatchMetadata, leftIntentionally, isSpectator, queueMode, queueParentCategory, matchJoinInProgress } = useGameStore();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const copy = matchErrorCopy(error);
  const cooldownError = error?.includes('RANKED_COOLDOWN:');
  const conduct = useRankedConduct(!!cooldownError);
  const canResume = !!lastMatchId && !leftIntentionally;
  const needsChoice = !canResume && !cancellationPending && copy.key === 'playPicker.selectionChanged';
  const retry = async (practice: boolean) => {
    if (pending.current || useGameStore.getState().matchJoinInProgress) return;
    pending.current = true; setBusy(true);
    try {
      if (cancellationPending) await cancelSearching();
      else if (canResume && lastMatchId) await joinDirectMatch(lastMatchId, lastMatchToken || undefined, {
        spectator: isSpectator, tournamentId: typeof lastMatchMetadata?.tournamentId === 'string' ? lastMatchMetadata.tournamentId : undefined,
      });
      else await (practice ? startPractice() : startSearching());
    } catch { /* The store publishes the recoverable error. */ }
    finally { pending.current = false; setBusy(false); }
  };
  return (
    <MatchShell title={t('matchUi.matchPaused')} onBack={returnToHome} className="duel--error">
      <div className="duel-empty">
        <span className="duel-result-emblem">
          <XIcon size={30} />
        </span>
        <h1>{t(cancellationPending ? 'matchUi.cancelFailed' : cooldownError ? 'rankedConduct.title' : 'matchUi.couldNotStart')}</h1>
        <p data-feedback="notice" role="alert">{cancellationPending ? t('matchUi.searchCleanupPending') : cooldownError ? conduct.remainingMs > 0
          ? t('rankedConduct.restricted',{time:formatConductTime(conduct.remainingMs)}) : t('rankedConduct.checkRestriction')
          : copy.key ? t(copy.key) : playerErrorText(t, error, 'match')}</p>
        {cooldownError && <p>{t('rankedConduct.practiceAvailable')}</p>}
        {needsChoice && onChooseOpponent ? (
          <button className="duel-button" onClick={() => {
            returnToHome();
            onChooseOpponent(undefined, queueMode);
          }}>{t('playPicker.chooseTopic')}</button>
        ) : (cancellationPending || canResume || queueParentCategory) && (
          <>
            <button className="duel-button" disabled={busy || matchJoinInProgress || (queueMode !== 'practice' && !!cooldownError && conduct.remainingMs > 0)} onClick={() => void retry(queueMode === 'practice')}>
              {t(busy || matchJoinInProgress ? cancellationPending ? 'matchUi.cancelling' : 'matchUi.preparingMatch' : 'common.retry')}
            </button>
            {!cancellationPending && !canResume && queueMode !== 'practice' && <button className="duel-button duel-button--secondary"
              disabled={busy || matchJoinInProgress} onClick={() => void retry(true)}>{t('matchUi.tryPractice')}</button>}
          </>
        )}
        <button className="duel-button duel-button--secondary" onClick={returnToHome}>
          {t('common.back')}
        </button>
      </div>
    </MatchShell>
  );
}
