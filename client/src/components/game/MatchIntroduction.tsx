import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { useGameStore } from '../../stores/gameStore';
import { XIcon } from '../ui/Icons';
import { PlayerIdentity } from './MatchUI';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/match-introduction.css';

/** R08: a shared player composition for joining and the server countdown. */
export function MatchIntroduction({ countdown }: { countdown?: number }) {
  const { t } = useTranslation();
  const motionEnabled = useMotionEnabled();
  const openLeavePrompt = useGameStore((state) => state.openLeavePrompt);
  const { user, left, right, topic, practice, isSpectator } = useMatchIdentity();
  const hasPlayers = practice || Boolean(left && right);
  const heading = t(
    practice
      ? 'search.modePractice'
      : isSpectator
        ? 'matchUi.spectating'
        : hasPlayers
          ? 'matchUi.opponentFound'
          : 'matchUi.connectingPlayers'
  );
  const name = left?.username || (!isSpectator ? user?.displayName : undefined) || t('countdown.you');
  const [clock, setClock] = useState({ seconds: countdown ?? 0, progress: 1 });
  useEffect(() => {
    if (countdown == null) return;
    const duration = Math.max(0, countdown) * 1000;
    const end = Date.now() + duration;
    const update = () => {
      const remaining = Math.max(0, end - Date.now());
      setClock({ seconds: Math.ceil(remaining / 1000), progress: duration ? remaining / duration : 0 });
    };
    update();
    const interval = window.setInterval(() => {
      update();
      if (Date.now() >= end) window.clearInterval(interval);
    }, 100);
    return () => window.clearInterval(interval);
  }, [countdown]);
  return (
    <main
      className={'duel arena match-introduction' + (practice ? ' match-introduction--solo' : '')}
      aria-labelledby="match-introduction-title"
      data-motion={motionEnabled ? 'running' : 'reduced'}
    >
      <div className="match-introduction__energy" aria-hidden="true"><i /><i /><i /></div>
      <header className="match-introduction__header">
        <span>{topic?.name || t('matchUi.liveMatch')}</span>
        <button className="duel-icon-button" onClick={openLeavePrompt} aria-label={t('game.leave')}>
          <XIcon size={20} />
        </button>
      </header>
      <div className="match-introduction__body">
        <h1 id="match-introduction-title">{heading}</h1>
        {hasPlayers ? (
          <div className="match-introduction__players">
            <PlayerIdentity
              name={name}
              src={left?.avatarUrl || (!isSpectator ? user?.photoUrl : undefined)}
              detail={
                practice
                  ? t('matchUi.yourOwnPace')
                  : left?.mmr != null
                    ? <><AnimatedNumber value={left.mmr} duration={650} /> {t('results.mmr')}</>
                    : undefined
              }
            />
            {!practice && right && (
              <>
                <div className="match-introduction__divider" aria-hidden="true">
                  <svg viewBox="0 0 100 100" fill="none">
                    <circle cx="50" cy="50" r="46" />
                    <path d="M55 21 32 55h17l-4 24 25-36H53z" fill="white" />
                  </svg>
                </div>
                <PlayerIdentity
                  name={right.username}
                  src={right.avatarUrl}
                  tone="opponent"
                  detail={right.mmr != null ? <><AnimatedNumber value={right.mmr} duration={800} /> {t('results.mmr')}</> : undefined}
                />
              </>
            )}
          </div>
        ) : (
          <div className="match-introduction__connecting" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
        <div className="match-introduction__status" role="status">
          {countdown != null ? (
            <>
              <div
                className="match-introduction__clock"
                role="timer"
                aria-label={t('matchUi.secondsLeft', { count: clock.seconds })}
              >
                <svg viewBox="0 0 80 80" fill="none" aria-hidden="true">
                  <circle cx="40" cy="40" r="35" className="match-introduction__clock-track" />
                  <circle
                    cx="40"
                    cy="40"
                    r="35"
                    className="match-introduction__clock-progress"
                    pathLength="1"
                    strokeDasharray="1"
                    strokeDashoffset={1 - clock.progress}
                  />
                </svg>
                <strong key={clock.seconds}>{clock.seconds > 0 ? clock.seconds : t('matchUi.go')}</strong>
                <i key={'wave-' + clock.seconds} className="match-introduction__clock-wave" aria-hidden="true" />
                <i key={'echo-' + clock.seconds} className="match-introduction__clock-wave match-introduction__clock-wave--echo" aria-hidden="true" />
              </div>
              <span>
                {t(
                  clock.seconds > 0
                    ? 'matchMotion.startsIn'
                    : practice
                      ? 'matchUi.practiceStarting'
                      : 'matchUi.startingTogether'
                )}
              </span>
            </>
          ) : (
            <span>
              {t(
                practice
                  ? 'matchUi.preparingPractice'
                  : hasPlayers
                    ? 'matchUi.connectingPlayers'
                    : 'matchUi.getReady'
              )}
            </span>
          )}
        </div>
      </div>
    </main>
  );
}
