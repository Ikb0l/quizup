import { QuestionImage } from './QuestionImage';
import type { QuestionImage as ImageDescriptor } from '../../shared/types/game';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { ArrowLeftIcon, BoltIcon, BookIcon, CheckIcon, CrownIcon, XIcon } from '../ui/Icons';
import type { ScoreAward } from './MatchEffects';
import { LeaderFire } from './LeaderFire';
import { getPlayerInitials } from '../../lib/player-name';
import { useProfileImage } from '../../hooks/useProfileImage';

export function MatchAvatar({
  name,
  src,
  mystery = false,
}: {
  name: string;
  src?: string;
  mystery?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const resolved = useProfileImage(src);
  return (
    <span className={'duel-avatar' + (mystery ? ' duel-avatar--mystery' : '')} aria-hidden="true">
      {resolved.src && failed !== resolved.src ? (
        <img src={resolved.src} alt="" onError={() => setFailed(resolved.src)} />
      ) : mystery ? (
        '?'
      ) : (
        getPlayerInitials(name)
      )}
    </span>
  );
}

export function MatchShell({
  children,
  title,
  onBack,
  backLabel,
  className = '',
  reading,
}: {
  children: ReactNode;
  title: string;
  onBack?: () => void;
  backLabel?: string;
  className?: string;
  reading?: boolean;
}) {
  const { t } = useTranslation();
  const motionEnabled = useMotionEnabled();
  return (
    <main className={'duel arena ' + className} data-motion={motionEnabled ? 'running' : 'reduced'} data-reading={reading || undefined}>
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
          <span className="duel-header__title">{title}</span>
          <span className="duel-header__mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="m14 2-10 12h7l-1 8 10-12h-7z" />
            </svg>
          </span>
        </header>
        {children}
      </div>
    </main>
  );
}

export function PlayerIdentity({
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
  return (
    <div className={'duel-player duel-player--' + tone} data-outcome={outcome}>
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
}

export function MatchScoreboard({
  finalScores,
  seconds,
  progress,
  awards = [],
}: {
  finalScores?: Record<string, number>;
  seconds?: number;
  progress?: number;
  awards?: ScoreAward[];
}) {
  const { t } = useTranslation();
  const { left, right, user, practice, isSpectator } = useMatchIdentity();
  const myName = left?.username || (!isSpectator ? user?.displayName : undefined) || t('game.playerOne');
  const leftScore = left ? (finalScores?.[left.userId] ?? left.score) : 0;
  const rightScore = right ? (finalScores?.[right.userId] ?? right.score) : 0;
  const competitive = !practice && Boolean(left && right);
  const leftLeading = competitive && leftScore > rightScore;
  const rightLeading = competitive && rightScore > leftScore;
  const leaderEffects = <>
    <LeaderFire />
    <i className="duel-scoreboard__leader-crown" role="img" aria-label={t('matchMotion.leading')}><CrownIcon size={14} /></i>
  </>;
  return (
    <div
      className={'duel-scoreboard' + (practice ? ' duel-scoreboard--solo' : '')}
      role="group"
      aria-label={t('matchUi.scoreboard')}
    >
      <div className="duel-scoreboard__player" data-score-player={left?.userId} data-leading={leftLeading || undefined}>
        <MatchAvatar name={myName} src={left?.avatarUrl || (!isSpectator ? user?.photoUrl : undefined)} />
        {leftLeading && leaderEffects}
        <i className="duel-scoreboard__halo" aria-hidden="true" />
        {awards
          .filter((award) => award.userId === left?.userId && award.points > 0)
          .map((award) => (
            <small key={award.userId} className="duel-scoreboard__gain">
              +{award.points}
            </small>
          ))}
        <span title={myName}><bdi className="duel-scoreboard__name" dir="auto">{myName}</bdi><small>{left?.rankTier}</small></span>
        <strong style={{ '--score-digits': String(leftScore).length } as CSSProperties}>
          <span className="duel-score-value" key={leftScore}>
            {leftScore}
          </span>
        </strong>
      </div>
      {seconds != null ? (
        <span
          className={'duel-timer' + (seconds <= 5 ? ' duel-timer--urgent' : '')}
          role="timer"
          aria-label={t('matchUi.secondsLeft', { count: seconds })}
          style={{ '--timer-turn': `${360 * (1 - (progress ?? 1))}deg` } as CSSProperties}
        >
          <svg viewBox="0 0 66 66" fill="none" aria-hidden="true">
            <circle className="duel-timer__track" cx="33" cy="33" r="29" strokeWidth="2" />
            <circle
              className="duel-timer__value"
              cx="33"
              cy="33"
              r="29"
              strokeWidth="3"
              strokeDasharray={182.212}
              strokeDashoffset={182.212 * (1 - (progress ?? 1))}
            />
          </svg>
          <span className="duel-timer__tip" aria-hidden="true">
            <i />
          </span>
          <strong key={seconds <= 5 ? seconds : 'steady'}>{seconds}</strong>
        </span>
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
          <MatchAvatar name={right?.username || t('game.playerTwo')} src={right?.avatarUrl} />
          {rightLeading && leaderEffects}
          <i className="duel-scoreboard__halo" aria-hidden="true" />
          {awards
            .filter((award) => award.userId === right?.userId && award.points > 0)
            .map((award) => (
              <small key={award.userId} className="duel-scoreboard__gain">
                +{award.points}
              </small>
            ))}
          <span title={right?.username}><bdi className="duel-scoreboard__name" dir="auto">{right?.username || t('game.playerTwo')}</bdi><small>{right?.rankTier}</small></span>
          <strong style={{ '--score-digits': String(rightScore).length } as CSSProperties}>
            <span className="duel-score-value" key={rightScore}>
              {rightScore}
            </span>
          </strong>
        </div>
      )}
    </div>
  );
}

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

export function MatchAnswers({
  options,
  selected,
  correct,
  opponentSelected,
  locked = false,
  waiting = false,
  showScores = false,
  entering = false,
  onAnswer,
}: {
  options: string[];
  selected: number | null;
  correct?: number;
  opponentSelected?: number | null;
  locked?: boolean;
  waiting?: boolean;
  showScores?: boolean;
  entering?: boolean;
  onAnswer?: (index: number) => void;
}) {
  const { t } = useTranslation();
  const { left, right, practice } = useMatchIdentity();
  const total = useGameStore(state => state.currentQuestion?.totalQuestions || 1);
  const showOpponent = useSettingsStore(state => state.settings.showOpponentProgress);
  // Score ceiling: 100 base + up to 50 speed + 60 streak points per question.
  const ceiling = Math.max(210 * total, left?.score || 0, right?.score || 0);
  const rail = (score: number, name: string, opponent = false) => (
    <div className={'duel-score-rail' + (opponent ? ' duel-score-rail--opponent' : '')}
      data-leading={!practice && score > (opponent ? left?.score || 0 : right?.score || 0) || undefined}
      role="progressbar" aria-label={t('matchUi.playerScore', { name })} aria-valuenow={score} aria-valuemin={0} aria-valuemax={ceiling}>
      <span style={{ transform: `scaleY(${Math.max(0, Math.min(1, score / ceiling))})` }} />
    </div>
  );
  return (
    <div className={showScores ? 'duel-answer-stage' : undefined}>
    {showScores && rail(left?.score || 0, left?.username || t('countdown.you'))}
    <div className="duel-answers" role="group" aria-label={t('matchUi.answerChoices')} aria-busy={waiting} data-entering={entering || undefined} tabIndex={showScores ? 0 : undefined} style={{ '--answer-count': options.length } as CSSProperties}>
      {options.map((option, index) => {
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
            data-long={option.length > 46 || undefined}
            disabled={locked || correct != null}
            aria-pressed={isSelected}
            onClick={() => onAnswer?.(index)}
          >
            <span className="duel-answer__body">
              <span>{option}</span>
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
            {isCorrect && <span className="duel-answer__sparkles" aria-hidden="true"><i /><i /><i /><i /></span>}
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
    {showScores && (!practice && showOpponent ? rail(right?.score || 0, right?.username || t('game.playerTwo'), true) : <span />)}
    </div>
  );
}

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
  return (
    <div className={'duel-question-layout' + (passage ? ' duel-question-layout--passage' : '')}>
      <section className={'duel-question' + (image ? ' duel-question--image' : '')}>
        <div className="duel-question-copy" role="region" aria-label={t('game.question')} tabIndex={0}>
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
