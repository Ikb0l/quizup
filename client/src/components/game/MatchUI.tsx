import { PortraitIgnition } from '../ui/PortraitIgnition';
import { FrameArtwork } from '../progression/FrameArtwork';
import { QuestionImage } from './QuestionImage';
import type { QuestionImage as ImageDescriptor } from '../../shared/types/game';
import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchIdentity, useMatchPublicIdentity } from '../../hooks/useMatchPresentation';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { useMatchState } from '../../hooks/useMatchSession';
import { useSettingsStore } from '../../stores/settingsStore';
import { ArrowLeftIcon, BoltIcon, BookIcon, CheckIcon, CrownIcon, XIcon } from '../ui/Icons';
import type { ScoreAward } from './MatchEffects';
import { VictoryFire, StreakBadge, type FeedbackText } from './MatchFeedbackView';
import { normalizeFeedbackSnapshot, type FeedbackProfile } from '../../lib/gameplay/matchFeedback';
import { TimerDial } from './MatchTimerDial';
import { getPlayerInitials } from '../../lib/player-name';
import { localizeBooleanOptions } from '../../lib/gameplay/booleanOptionLabels';
import { useProfileImage } from '../../hooks/useProfileImage';
import { safeFrameId } from '../progression/presentation';
import { createRevealMotion } from '../../lib/gameplay/revealMotion';
import { streakProgress } from '../../lib/gameplay/matchMoments';
import { streakLength, streakTier } from '../../lib/gameplay/streakMilestones';
import '../../styles/match-reactions.css';
import { useGameplayHandoff } from '../../hooks/useMatchHandoff';
import { useQuestionTypography } from '../../hooks/useQuestionTypography';

export const MatchAvatar = memo(function MatchAvatar({
  name,
  src,
  mystery = false,
}: {
  name: string;
  src?: string;
  mystery?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const resolved = useProfileImage(mystery ? undefined : src);
  const image = resolved.status === 'ready' && resolved.src && failed !== resolved.src ? resolved.src : undefined;
  return (
    <span className={'duel-avatar' + (mystery ? ' duel-avatar--mystery' : '')} data-media-state={resolved.status} aria-hidden="true">
      <span className="duel-avatar__fallback">{mystery ? '?' : getPlayerInitials(name)}</span>
      {image && <img src={image} alt="" onError={() => setFailed(image)} />}
    </span>
  );
});

/** A fixed anchor keeps portraits, equipped frames and effects aligned in every layout. */
const MatchPortrait = memo(function MatchPortrait({
  userId, name, src, leading, wasLeading, answered, roundKey, result, momentum, formatLength, feedback,
}: {
  userId?: string; name: string; src?: string; leading: boolean; wasLeading: boolean;
  answered: boolean; roundKey: string;
  result?: { correct: boolean; answerIndex: number | null; streak: number };
  momentum?: ReturnType<typeof streakProgress>;
  formatLength: number;
  feedback: FeedbackProfile;
}) {
  const { t } = useTranslation();
  const identity = useMatchPublicIdentity(userId);
  const frameId = safeFrameId(identity?.frame?.id);
  const motion = useMotionEnabled();
  const avatarMedia = useProfileImage(src);
  const mediaReady = !src || avatarMedia.status === 'ready' || avatarMedia.status === 'error';
  const portrait = useRef<HTMLDivElement>(null);
  useGameplayHandoff(portrait, userId, motion && mediaReady);
  const receipt = useRef<HTMLElement>(null);
  const previous = useRef({ roundKey, answered });
  useLayoutEffect(() => {
    const received = previous.current.roundKey === roundKey && !previous.current.answered && answered;
    previous.current = { roundKey, answered };
    if (!received || !motion || feedback.intensity === 'off' || document.hidden || !receipt.current || typeof receipt.current.animate !== 'function') return;
    const timeline = createRevealMotion(360);
    timeline.play(receipt.current, [
      { opacity: 0, transform: 'scale(.94)' },
      { opacity: .9, transform: 'scale(1.06)', offset: .25 },
      { opacity: 0, transform: 'scale(1.25)' },
    ], 360);
    const cancel = () => timeline.cancel();
    document.addEventListener('visibilitychange', cancel);
    return () => { cancel(); document.removeEventListener('visibilitychange', cancel); };
  }, [answered, roundKey, motion, feedback.intensity]);
  const newLeader = leading && !wasLeading && !!result;
  const text: FeedbackText = (key, values) => t('matchFeedback.' + key, values);
  return <div ref={portrait} className="duel-portrait" data-result={result ? result.answerIndex == null ? 'timeout' : result.correct ? 'correct' : 'wrong' : undefined}
    data-lead-enter={newLeader || undefined}>
    {leading && <div className="duel-portrait__leader">
      <i className="duel-scoreboard__leader-crown" role="img" aria-label={t('matchMotion.leading')}><CrownIcon size={14} /></i>
    </div>}
    {wasLeading && !leading && <i className="duel-portrait__leader" data-outgoing aria-hidden="true" />}
    {leading && <VictoryFire tier={4} profile={feedback} motion={motion} />}
    {newLeader && feedback.portraitFire && feedback.embers && feedback.intensity !== 'off' && <PortraitIgnition size="duel" />}
    <div className={'duel-portrait__body' + (frameId ? ' progression-portrait progression-portrait--ornate' : '')}>
      {frameId ? <><span className="progression-portrait__aperture"><MatchAvatar name={name} src={src} /></span><FrameArtwork key={frameId} frame={frameId} mode="off" className="duel-portrait__frame" /></> : <MatchAvatar name={name} src={src} />}
    </div>
    <i className="duel-scoreboard__halo" aria-hidden="true" />
    <i ref={receipt} className="duel-portrait__receipt" aria-hidden="true" />
    <i className="duel-portrait__result" aria-hidden="true" />
    {result?.correct && streakTier(result.streak, formatLength, feedback.milestones) > 0 && <i className="duel-portrait__streak" aria-hidden="true"><svg viewBox="0 0 80 80" fill="none"><circle cx="40" cy="40" r="35" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray="58 22 12 128" /></svg></i>}
    {feedback.streakBadge && momentum && <StreakBadge streak={momentum.streak} tier={momentum.tier} text={text} />}
  </div>;
});

export function MatchShell({
  id,
  children,
  title,
  onBack,
  backLabel,
  className = '',
  reading,
  headerAction,
  quiet = false,
}: {
  id?: string;
  children: ReactNode;
  title: string;
  onBack?: () => void;
  backLabel?: string;
  className?: string;
  reading?: boolean;
  headerAction?: ReactNode;
  quiet?: boolean;
}) {
  const { t } = useTranslation();
  const motionEnabled = useMotionEnabled();
  const notice = useMatchState(state => state.notice);
  const reconnecting = useMatchState(state => !state.savedChallenge && state.connectionState !== 'connected'
    && ['round_intro', 'question', 'reveal'].includes(state.phase));
  const recovered = useMatchState(state => state.phase === 'round_intro' ? state.roundIntro?.authoritativeSnapshot
    : state.phase === 'question' ? state.currentQuestion?.authoritativeSnapshot
      : state.phase === 'reveal' ? state.lastReveal?.authoritativeSnapshot : false);
  const intensity = useMatchState(state => state.matchPacing.feedback?.intensity ?? 'standard');
  return (
    <main id={id} className={'duel arena ' + className} data-motion={motionEnabled && !quiet && !recovered && !reconnecting ? 'running' : 'reduced'} data-reading={reading || undefined} data-feedback-intensity={intensity}>
      <div className="duel-wrap">
        <header className="duel-header">
          {onBack ? (
            <button className="duel-icon-button" aria-label={backLabel || t('common.back')} onClick={onBack}>
              <ArrowLeftIcon size={22} />
            </button>
          ) : (
            <span className="duel-brand" aria-hidden="true">
              <BookIcon size={23} />
            </span>
          )}
          <span className="duel-header__title">{reconnecting
            ? <span role="status" className="duel-reconnecting">{t('matchGameplay.reconnecting')}</span>
            : title}</span>
          {headerAction ?? <span className="duel-header__mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="m14 2-10 12h7l-1 8 10-12h-7z" />
            </svg>
          </span>}
        </header>
        {notice && <div className="match-session-notice">{notice}</div>}
        {children}
      </div>
    </main>
  );
}

export const PlayerIdentity = memo(function PlayerIdentity({
  name,
  src,
  detail,
  tone = 'you',
  score,
  outcome,
  mystery = false,
}: {
  name: string;
  src?: string;
  detail?: ReactNode;
  tone?: 'you' | 'opponent';
  score?: number;
  outcome?: 'win' | 'loss' | 'draw';
  mystery?: boolean;
}) {
  const motion = useMotionEnabled();
  const feedback = normalizeFeedbackSnapshot(useMatchState(state => state.matchPacing.feedback));
  return (
    <div className={'duel-player duel-player--' + tone} data-outcome={outcome}>
      {outcome === 'win' && <span className="duel-winner-fire"><VictoryFire tier={5} profile={feedback} motion={tone === 'you' && motion} /></span>}
      <MatchAvatar name={name} src={src} mystery={mystery} />
      <strong className="duel-player__name">{name}</strong>
      {score != null && (
        <strong className="duel-player__score" style={{ '--score-digits': String(Math.abs(score)).length } as CSSProperties}>
          <span key={score} className="duel-score-value">
            {score}
          </span>
        </strong>
      )}
      {detail != null && <span className="duel-player__detail">{detail}</span>}
    </div>
  );
});

export const MatchScoreboard = memo(function MatchScoreboard({
  finalScores,
  seconds,
  timerDeadlineMs,
  awards = [],
  waiting = false,
  timeLimitMs = 15000,
  showAnswered = false,
}: {
  finalScores?: Record<string, number>;
  seconds?: number;
  timerDeadlineMs?: number;
  awards?: ScoreAward[];
  waiting?: boolean;
  timeLimitMs?: number;
  showAnswered?: boolean;
}) {
  const { t } = useTranslation();
  const { left, right, user, practice, isSpectator, saved } = useMatchIdentity();
  const myName = left?.username || (!isSpectator ? user?.displayName : undefined) || t('game.playerOne');
  const leftScore = left ? (finalScores?.[left.userId] ?? left.score) : 0;
  const rightScore = right ? (finalScores?.[right.userId] ?? right.score) : 0;
  const competitive = !saved && !practice && Boolean(left && right);
  const showOpponentProgress = useSettingsStore(state => state.settings.showOpponentProgress);
  const warningAt = Math.min(5, Math.max(1, Math.floor(timeLimitMs / 3000)));
  const urgentAt = Math.min(3, Math.max(1, Math.floor(timeLimitMs / 5000)));
  const urgent = seconds != null && seconds <= urgentAt && !waiting;
  const warning = seconds != null && seconds <= warningAt && !waiting;
  const leftLeading = competitive && leftScore > rightScore;
  const rightLeading = competitive && rightScore > leftScore;
  const reveal = useMatchState(state => state.phase === 'reveal' && !state.lastReveal?.authoritativeSnapshot && state.lastReveal?.questionNumber === state.currentQuestion?.questionNumber ? state.lastReveal : null);
  const confirmedReveal = useMatchState(state => state.lastReveal);
  const question = useMatchState(state => state.currentQuestion);
  const phase = useMatchState(state => state.phase);
  const round = useMatchState(state => state.roundIntro);
  const incomingFeedback = useMatchState(state => state.matchPacing.feedback);
  const feedback = useMemo(() => normalizeFeedbackSnapshot(incomingFeedback), [incomingFeedback]);
  const stage = phase === 'round_intro' && round ? round : question;
  const momentum = useMemo(() => !isSpectator ? streakProgress(stage, confirmedReveal, left?.userId, feedback.milestones) : null,
    [isSpectator, stage, confirmedReveal, left?.userId, feedback.milestones]);
  const peerMomentum = useMemo(() => !saved && !practice ? streakProgress(stage, confirmedReveal, right?.userId, feedback.milestones) : null,
    [saved, practice, stage, confirmedReveal, right?.userId, feedback.milestones]);
  const before = useMatchState(state => state.currentQuestion?.scores);
  const roundKey = useMatchState(state => `${state.matchId}:${state.currentQuestion?.questionNumber}:${state.currentQuestion?.question.id}`);
  const beforeLeft = left ? before?.[left.userId] : undefined;
  const beforeRight = right ? before?.[right.userId] : undefined;
  const priorScoresKnown = !!reveal && competitive && beforeLeft != null && beforeRight != null;
  const leftWasLeading = priorScoresKnown ? (leftLeading || rightLeading) && beforeLeft > beforeRight : leftLeading;
  const rightWasLeading = priorScoresKnown ? (leftLeading || rightLeading) && beforeRight > beforeLeft : rightLeading;
  return (
    <div
      className={'duel-scoreboard' + (practice ? ' duel-scoreboard--solo' : '')}
      role="group"
      aria-label={t('matchUi.scoreboard')}
    >
      <div className="duel-scoreboard__player" data-score-player={left?.userId} data-leading={leftLeading || undefined}>
        <MatchPortrait userId={left?.userId} name={myName} src={left?.avatarUrl || (!isSpectator ? user?.photoUrl : undefined)}
          formatLength={streakLength(stage)} feedback={feedback}
          leading={leftLeading} wasLeading={leftWasLeading} answered={showAnswered && !!left?.hasAnswered}
          roundKey={roundKey} result={left ? reveal?.playerResults[left.userId] : undefined} momentum={momentum} />
        {awards
          .filter((award) => award.userId === left?.userId && award.points > 0)
          .map((award) => (
            <small key={award.userId} className="duel-scoreboard__gain">
              +{award.points}
            </small>
          ))}
        <span title={myName}><bdi className="duel-scoreboard__name" dir="auto">{myName}</bdi><small data-answered={showAnswered && left?.hasAnswered || undefined}>{showAnswered && left?.hasAnswered ? t('matchGameplay.answered') : left?.rankTier}</small></span>
        <strong style={{ '--score-digits': String(leftScore).length } as CSSProperties}>
          <span className="duel-score-value" data-score-total={leftScore} aria-hidden="true" aria-label={String(leftScore)} key={leftScore}>
            {leftScore}
          </span><span className="sr-only">{leftScore}</span>
        </strong>
      </div>
      {seconds != null ? (
        <TimerDial
          seconds={seconds}
          deadlineMs={timerDeadlineMs ?? null}
          timeLimitMs={timeLimitMs}
          urgent={urgent}
          warning={warning}
          waiting={waiting}
          ariaLabel={t('matchUi.secondsLeft', { count: seconds })}
        />
      ) : (
        <span className="duel-timer duel-timer--seal" aria-hidden="true">
          <BoltIcon size={25} />
        </span>
      )}
      {!practice && (
        <div
          className="duel-scoreboard__player duel-scoreboard__player--opponent"
          data-score-player={right?.userId}
          data-leading={rightLeading || undefined}
        >
          <MatchPortrait userId={right?.userId} name={right?.username || t('game.playerTwo')} src={right?.avatarUrl}
            formatLength={streakLength(stage)} feedback={feedback}
            leading={rightLeading} wasLeading={rightWasLeading} answered={showAnswered && showOpponentProgress && !!right?.hasAnswered}
            roundKey={roundKey} result={right ? reveal?.playerResults[right.userId] : undefined} momentum={peerMomentum} />
          {awards
            .filter((award) => award.userId === right?.userId && award.points > 0)
            .map((award) => (
              <small key={award.userId} className="duel-scoreboard__gain">
                +{award.points}
              </small>
            ))}
          <span title={right?.username}><bdi className="duel-scoreboard__name" dir="auto">{right?.username || t('game.playerTwo')}</bdi><small data-answered={showAnswered && showOpponentProgress && right?.hasAnswered || undefined}>{saved ? t(saved.opponentStatus === 'completed' ? 'savedChallenges.opponentStatus.completed' : 'savedChallenges.playsLater') : showAnswered && showOpponentProgress && right?.hasAnswered ? t('matchGameplay.answered') : right?.rankTier}</small></span>
          {!saved && <strong style={{ '--score-digits': String(rightScore).length } as CSSProperties}>
            <span className="duel-score-value" data-score-total={rightScore} aria-hidden="true" aria-label={String(rightScore)} key={rightScore}>
              {rightScore}
            </span><span className="sr-only">{rightScore}</span>
          </strong>}
        </div>
      )}
    </div>
  );
});

export function MatchProgress({
  current,
  total,
  seconds,
  progress,
}: {
  current: number;
  total: number;
  seconds?: number;
  progress?: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="duel-progress">
      <div>
        <span>{t('matchUi.questionOf', { current, total })}</span>
        {seconds != null && (
          <span className={seconds <= 3 ? 'duel-progress__urgent' : ''}>
            {t('matchUi.secondsLeft', { count: seconds })}
          </span>
        )}
      </div>
      <div
        className="duel-progress__track"
        role="progressbar"
        aria-label={t('matchUi.matchProgress')}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={current}
      >
        <span style={{ transform: `scaleX(${Math.min(1, current / Math.max(1, total))})` }} />
      </div>
      {progress != null && (
        <div className="duel-progress__time" aria-hidden="true">
          <span style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}
    </div>
  );
}

export const MatchAnswers = memo(function MatchAnswers({
  options,
  selected,
  correct,
  opponentSelected,
  locked = false,
  waiting = false,
  showScores = false,
  review = false,
  entering = false,
  feedback,
  onAnswer,
}: {
  options: string[];
  selected: number | null;
  correct?: number;
  opponentSelected?: number | null;
  locked?: boolean;
  waiting?: boolean;
  showScores?: boolean;
  review?: boolean;
  entering?: boolean;
  feedback?: ReactNode;
  onAnswer?: (index: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const localizedOptions = localizeBooleanOptions(options, i18n.resolvedLanguage || i18n.language);
  const typography = useQuestionTypography(JSON.stringify(localizedOptions));
  const { left, right, practice, saved } = useMatchIdentity();
  const total = useMatchState(state => state.currentQuestion?.totalQuestions || 1);
  const beforeScores = useMatchState(state => state.currentQuestion?.scores);
  const showOpponent = useSettingsStore(state => state.settings.showOpponentProgress);
  // Score ceiling: 100 base + up to 50 speed + 60 streak points per question.
  const ceiling = Math.max(210 * total, left?.score || 0, saved || practice ? 0 : right?.score || 0);
  const rail = (score: number, name: string, opponent = false) => (
    <div className={'duel-score-rail' + (opponent ? ' duel-score-rail--opponent' : '')}
      data-score-rail={opponent ? right?.userId : left?.userId}
      data-score-before={beforeScores?.[(opponent ? right?.userId : left?.userId) || '']}
      data-leading={!saved && !practice && score > (opponent ? left?.score || 0 : right?.score || 0) || undefined}
      data-empty={score <= 0 || undefined}
      role="progressbar" aria-label={t('matchUi.playerScore', { name })} aria-valuenow={score} aria-valuemin={0} aria-valuemax={ceiling}>
      <span style={{ transform: `scaleY(${Math.max(0, Math.min(1, score / ceiling))})` }} aria-hidden="true" />
      <i className="duel-score-rail__ticks" aria-hidden="true" />
      <i className="duel-score-rail__shine" aria-hidden="true" />
      <i className="duel-score-rail__level" style={{ transform: `translateY(${(1 - Math.max(0, Math.min(1, score / ceiling))) * 100}%)` }} aria-hidden="true">
        <i className="duel-score-rail__cap"><b /></i>
      </i>
      <i className="duel-score-rail__gain" aria-hidden="true" />
      <i className="duel-score-rail__streak" aria-hidden="true"><b /></i>
      <i className="duel-score-rail__milestones" aria-hidden="true">
        {[.25, .5, .75].map(threshold => <i key={threshold} data-threshold={threshold} style={{ bottom: `${threshold * 100}%` }}><b /><b /></i>)}
      </i>
    </div>
  );
  return (
    <div className={showScores ? 'duel-answer-stage' : undefined}>
    {showScores && rail(left?.score || 0, left?.username || t('countdown.you'))}
    <div ref={typography} className="duel-answers" role="group" aria-label={t('matchUi.answerChoices')} aria-busy={waiting} data-entering={entering || undefined} data-count={options.length} style={{ '--answer-count': options.length } as CSSProperties}>
      {localizedOptions.map((option, index) => {
        const isCorrect = correct === index;
        const isSelected = selected === index;
        const opponentHere = correct != null && opponentSelected === index;
        const isWrong = correct != null && !isCorrect && (isSelected || opponentHere);
        const state = isCorrect
          ? 'correct'
          : isWrong
            ? 'wrong'
            : isSelected ? 'selected' : 'default';
        const label = isCorrect ? t('matchUi.correctAnswer') : [isSelected ? t('matchUi.yourAnswer') : '', isWrong ? t('results.wrong') : ''].filter(Boolean).join('. ');
        return (
          <button
            type="button"
            key={index}
            className={'duel-answer duel-answer--' + state}
            style={{ '--answer-order': Math.min(index, 5) } as CSSProperties}
            data-opponent={opponentHere || undefined}
            disabled={locked || correct != null}
            aria-pressed={isSelected}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0 || !event.currentTarget.closest('[data-motion="running"]')) return;
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.style.setProperty('--press-x', `${event.clientX - rect.left}px`);
              event.currentTarget.style.setProperty('--press-y', `${event.clientY - rect.top}px`);
            }}
            onClick={() => onAnswer?.(index)}
          >
            <span className="duel-answer__effects" aria-hidden="true">
              <span className="duel-answer__press" />
              {showScores && <span className="duel-answer__sheen" />}
            </span>
            <span className="duel-answer__body">
              <span>{option}</span>
              {review && (isSelected || isCorrect) && <small>{t(isSelected ? 'matchUi.yourAnswer' : 'matchUi.correctAnswer')}</small>}
              {label && <span className="sr-only">{label}</span>}
            </span>
            <span className="duel-answer__mark">
              {isCorrect ? (
                <CheckIcon size={22} />
              ) : isWrong ? (
                <XIcon size={22} />
              ) : isSelected ? (
                <span className="duel-answer__selected-dot" />
              ) : null}
            </span>
            {opponentHere && (
              <span className="duel-answer__opponent" role="img" aria-label={t('matchUi.opponentAnswer')}>
                <svg viewBox="0 0 12 16" aria-hidden="true">
                  <path d="M12 0 0 8l12 8z" fill="currentColor" />
                </svg>
              </span>
            )}
          </button>
        );
      })}
    </div>
    {showScores && (!saved && !practice && showOpponent ? rail(right?.score || 0, right?.username || t('game.playerTwo'), true) : <span />)}
    {feedback && <div className="match-answer-feedback">{feedback}</div>}
    </div>
  );
});

export function QuestionContent({
  text,
  passage,
  image,
  children,
}: {
  text: string;
  passage?: string;
  image?: ImageDescriptor | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const stage = useMatchState(state => state.currentQuestion);
  const typography = useQuestionTypography(JSON.stringify([text, passage, image?.id]));
  const stageLabel = stage?.stage === 'overtime'
    ? t('matchSequence.overtimeQuestion', { block: stage.overtimeBlock, number: stage.blockQuestionNumber, total: stage.blockLength })
    : stage?.lastQuestionOfStage ? t('matchSequence.finalQuestion') : null;
  return (
    <div className={'duel-question-layout' + (passage ? ' duel-question-layout--passage' : '') + (image ? ' duel-question-layout--image' : '')}>
      <section ref={typography} className={'duel-question' + (image ? ' duel-question--image' : '')} data-layout={passage ? 'reading' : 'fixed'}
        style={image ? { '--question-image-ratio': image.width / image.height } as CSSProperties : undefined}>
        <div className="duel-question-copy" role="region" aria-label={t('game.question')} tabIndex={0}>
          {stageLabel && <span className="match-stage-label" data-stage={stage?.stage}>{stageLabel}</span>}
          <h1>{text}</h1>
          {passage && (
            <details className="duel-passage" open>
              <summary>{t('matchUi.readingPassage')}</summary>
              <div>{passage}</div>
            </details>
          )}
        </div>
        {image && <QuestionImage key={image.id} image={image} />}
        {children}
      </section>
    </div>
  );
}
