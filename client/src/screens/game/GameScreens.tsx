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
import { useMatchIdentity, useQuestionClock } from '../../hooks/useMatchPresentation';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useGameStore, type MmrChange } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useAuthStore } from '../../stores/authStore';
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
    case 'countdown': return <CountdownScreen />;
    case 'round_intro': return <RoundIntroScreen />;
    case 'question': return <QuestionScreen />;
    case 'reveal': return <RevealScreen />;
    case 'ended': return <ResultsScreen {...props} />;
    case 'error': return <ErrorScreen />;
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
  return show ? <div className="ranked-afk-warning" role="alert">{t('rankedConduct.afkWarning')}</div> : null;
}

export function QuestionScreen() {
  const { t } = useTranslation();
  useEffect(warmMatchArtwork, []);
  const {
    currentQuestion,
    selectedAnswer,
    answerSubmitted,
    submitAnswer,
    connectionState,
    openLeavePrompt,
    error,
    timeLimitMs,
  } = useMatchState(useShallow(state => ({
    currentQuestion: state.currentQuestion,
    selectedAnswer: state.selectedAnswer,
    answerSubmitted: state.answerSubmitted,
    submitAnswer: state.submitAnswer,
    connectionState: state.connectionState,
    openLeavePrompt: state.openLeavePrompt,
    error: state.error,
    timeLimitMs: state.timeLimitMs,
  })));
  const { isSpectator, topic, left } = useMatchIdentity();
  const settings = useSettingsStore((state) => state.settings);
  const { seconds, reading, answersReady, readSeconds, optionsEntering, deadlineMs, readStartMs, answerStartMs } = useQuestionClock();
  const confirmed = Boolean(left?.hasAnswered || (left && currentQuestion?.answeredBy?.[left.userId]));
  const expired = seconds <= 0;
  useAnswerWarning(seconds, answersReady, settings.showTimer && !isSpectator && !answerSubmitted && !confirmed && connectionState === 'connected');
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
  if (!currentQuestion) return <RoundLoadingScreen />;
  const locked = answerSubmitted || confirmed || !answersReady || expired || connectionState !== 'connected' || isSpectator;
  return (
    <MatchShell
      title={topic?.name || t('matchUi.liveMatch')}
      onBack={openLeavePrompt}
      backLabel={t('game.leave')}
      className="duel-live duel--question"
      reading={!answersReady}
    >
      <MatchScoreboard
        seconds={settings.showTimer && answersReady ? seconds : undefined}
        timerDeadlineMs={settings.showTimer && answersReady ? deadlineMs ?? undefined : undefined}
        timeLimitMs={timeLimitMs}
        waiting={answerSubmitted || confirmed}
        showAnswered={answersReady}
      />
      <RankedAfkWarning />
      <QuestionContent
        key={`${currentQuestion.questionNumber}:${currentQuestion.question.id}`}
        text={currentQuestion.question.text}
        passage={currentQuestion.question.passage} image={currentQuestion.question.image}
      >
        {answersReady ? <MatchAnswers
          showScores
          entering={optionsEntering}
          options={currentQuestion.question.options}
          selected={isSpectator ? null : selectedAnswer}
          locked={locked}
          waiting={answerSubmitted}
          onAnswer={handleAnswer}
          feedback={feedback}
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
    </MatchShell>
  );
}

export function RevealScreen() {
  const { t } = useTranslation();
  const { currentQuestion, lastReveal, pendingQuestion, consumePendingQuestion, openLeavePrompt } =
    useMatchState();
  const { left, right, topic, practice, isSpectator } = useMatchIdentity();
  // A server question always wins over decorative reveal animations.
  useEffect(() => {
    if (pendingQuestion) consumePendingQuestion();
  }, [pendingQuestion, consumePendingQuestion]);
  // Saved sessions retain the previous answer for feedback while a new question
  // is open. Wait for its matching reveal before mounting effects: the provider
  // publishes the next snapshot in a layout effect, after its children render.
  if (!currentQuestion || !lastReveal || lastReveal.questionNumber !== currentQuestion.questionNumber) return <RoundLoadingScreen />;
  const mine = left ? lastReveal.playerResults[left.userId] : undefined;
  const theirs = right ? lastReveal.playerResults[right.userId] : undefined;
  const awards: ScoreAward[] = [];
  if (!lastReveal.authoritativeSnapshot && left && mine) awards.push({ userId: left.userId, points: mine.scoreGained, tone: 'you' });
  if (!lastReveal.authoritativeSnapshot && !practice && right && theirs)
    awards.push({ userId: right.userId, points: theirs.scoreGained, tone: 'opponent' });
  return (
    <MatchShell
      title={topic?.name || t('matchUi.liveMatch')}
      onBack={openLeavePrompt}
      backLabel={t('game.leave')}
      className="duel-live duel--reveal"
    >
      <MatchScoreboard awards={awards} />
      <RankedAfkWarning />
      <QuestionContent text={currentQuestion.question.text} passage={currentQuestion.question.passage} image={currentQuestion.question.image}>
        <MatchAnswers
          showScores
          options={currentQuestion.question.options}
          selected={isSpectator ? null : (mine?.answerIndex ?? null)}
          correct={lastReveal.correctIndex}
          opponentSelected={!practice ? theirs?.answerIndex : undefined}
          feedback={<MatchFeedbackPanel />}
        />
      </QuestionContent>
      <ScoreAwards key={`${currentQuestion.questionNumber}:${currentQuestion.question.id}`} awards={awards} />
    </MatchShell>
  );
}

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
}: {
  onOpenTopic?: (id: string) => void;
  onOpenTournament?: (id: string) => void;
  onOpenRewards?: () => void;
  onOpenSeason?: (id: string) => void;
}) {
  const { t } = useTranslation();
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
  } = useGameStore();
  const { user, left, right, topic, practice, isSpectator } = useMatchIdentity();
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const automaticQueueEnabled = useSettingsStore((state) => state.settings.autoQueue);
  const tournamentId = matchResult?.tournamentId;
  const cancelled = matchResult?.outcome === 'cancelled_void';
  const conductRelevant = !practice && !isSpectator && !tournamentId
    && ['forfeit', 'surrender', 'no_show', 'afk', 'all_disconnected'].includes(matchResult?.reason || '');
  const conduct = useRankedConduct(conductRelevant);
  const restricted = conductRelevant && conduct.remainingMs > 0;
  const possibleRestriction = conductRelevant && matchResult?.winnerId !== user?.userId;
  const autoQueue = automaticQueueEnabled && !tournamentId && !cancelled && !restricted && !possibleRestriction;
  const [showReview, setShowReview] = useState(false);
  const [autoQueueCancelled, setAutoQueueCancelled] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!practice) void refreshProfile();
  }, [practice, refreshProfile]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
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
  const feedback = normalizeFeedbackSnapshot(useGameStore(state => state.matchPacing.feedback));
  if (!matchResult) return null;
  const winner = matchResult.winnerId === user?.userId;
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
  const rematchOpen =
    !tournamentId &&
    !practice &&
    !isSpectator &&
    !!matchResult.rematchAvailable &&
    (matchResult.rematchExpiresAt || 0) > now - (serverTimeOffsetMs || 0) &&
    right?.connected !== false;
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
    >
      {!practice && !isSpectator && winner && !cancelled && <MatchCelebration />}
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
          outcome: practice || cancelled ? undefined : matchResult.isDraw ? 'draw' : matchResult.winnerId === left?.userId ? 'win' : 'loss',
          detail: leftChange != null ? `${leftChange >= 0 ? '+' : ''}${leftChange} ${t('results.mmr')}` : practice ? t('results.practiceScore') : undefined,
        }}
        right={practice ? undefined : { name: right?.username || t('game.playerTwo'), src: right?.avatarUrl,
          score: right ? (matchResult.finalScores[right.userId] ?? 0) : 0,
          outcome: cancelled ? undefined : matchResult.isDraw ? 'draw' : matchResult.winnerId === right?.userId ? 'win' : 'loss',
          detail: rightChange != null ? `${rightChange >= 0 ? '+' : ''}${rightChange} ${t('results.mmr')}` : undefined,
        }}
        summary={!isSpectator && !cancelled ? t(tournamentId ? 'tournament2026.matchResultHint' : practice ? 'matchUi.practiceResultHint' : winner ? 'matchUi.victoryHint' : matchResult.isDraw ? 'matchUi.drawHint' : 'matchUi.defeatHint') : undefined}
      />
      <div className="duel-result-followup">
      {!practice && !isSpectator && !cancelled && !matchResult.ratingPending && ratingPolicy?.mode === 'global' && matchId && user?.userId &&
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
            <button className="duel-button duel-button--another duel-button--wide" disabled={restricted} onClick={playAgain}>
              {t(practice ? 'results.playAgain' : 'matchUi.anotherOpponent')}
            </button>
          )
        )}
        {!reviewFirst && reviewAction}
        {!tournamentId && !practice && !isSpectator && (rematchFailed || !rematchOpen) && (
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
      {!isSpectator && !cancelled && <ProgressionReceiptCard variant="match" matchId={matchId} onDetailsOpen={() => setAutoQueueCancelled(true)} onExploreRewards={exploreRewards} deferCelebration={!!tournamentId || showReview || rematchRequested || opponentRematchRequested} />}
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

export function ErrorScreen() {
  const { t } = useTranslation();
  const { error, returnToHome, startPractice, startSearching, queueMode, queueParentCategory, matchJoinInProgress } = useGameStore();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const copy = matchErrorCopy(error);
  const cooldownError = error?.includes('RANKED_COOLDOWN:');
  const conduct = useRankedConduct(!!cooldownError);
  const retry = async (practice: boolean) => {
    if (pending.current || useGameStore.getState().matchJoinInProgress) return;
    pending.current = true; setBusy(true);
    try { await (practice ? startPractice() : startSearching()); }
    finally { pending.current = false; setBusy(false); }
  };
  return (
    <MatchShell title={t('matchUi.matchPaused')} onBack={returnToHome} className="duel--error">
      <div className="duel-empty">
        <span className="duel-result-emblem">
          <XIcon size={30} />
        </span>
        <h1>{t(cooldownError ? 'rankedConduct.title' : 'matchUi.couldNotStart')}</h1>
        <p role="alert">{cooldownError ? conduct.remainingMs > 0
          ? t('rankedConduct.restricted',{time:formatConductTime(conduct.remainingMs)}) : t('rankedConduct.checkRestriction')
          : copy.key ? t(copy.key) : copy.message}</p>
        {cooldownError && <p>{t('rankedConduct.practiceAvailable')}</p>}
        {queueParentCategory && (
          <>
            <button className="duel-button" disabled={busy || matchJoinInProgress || (queueMode !== 'practice' && !!cooldownError && conduct.remainingMs > 0)} onClick={() => void retry(queueMode === 'practice')}>
              {t(busy || matchJoinInProgress ? 'matchUi.preparingMatch' : 'common.retry')}
            </button>
            {queueMode !== 'practice' && <button className="duel-button duel-button--secondary"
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
