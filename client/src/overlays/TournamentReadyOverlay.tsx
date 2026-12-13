import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MatchAvatar } from '../components/game/MatchUI';
import {
  getTournamentJoinErrorMessage,
  isTournamentJoinRecoveryRequired,
} from '../components/tournament/joinErrors';
import { BoltIcon, CheckIcon } from '../components/ui/Icons';
import { useDialog } from '../hooks/useDialog';
import { useMotionEnabled } from '../hooks/useMotionEnabled';
import { TournamentReadyRing } from '../components/tournament/TournamentMotion';
import { VectorMotion } from '../components/ui/VectorMotion';
import { useAuthStore } from '../stores/authStore';
import { useGameStore } from '../stores/gameStore';
import { useTournamentStore, type ReadyCheckState } from '../stores/tournamentStore';
import '../styles/tournament-ready.css';

export function ReadyCheckOverlay() {
  const readyCheck = useTournamentStore((state) => state.readyCheck);
  return readyCheck ? <TournamentReadyDialog key={readyCheck.sessionId} readyCheck={readyCheck} /> : null;
}

function TournamentReadyDialog({ readyCheck }: { readyCheck: ReadyCheckState }) {
  const { t } = useTranslation();
  const motion = useMotionEnabled();
  const user = useAuthStore((state) => state.user);
  const phase = useGameStore((state) => state.phase);
  const gameJoinInProgress = useGameStore((state) => state.matchJoinInProgress);
  const gameLastMatchId = useGameStore((state) => state.lastMatchId);
  const gameError = useGameStore((state) => state.error);
  const {
    confirmReady,
    cancelReadyCheck,
    refreshReadyCheck,
    clearActionError,
    isReadyConfirming,
    isReadyCancelling,
    actionError,
    currentTournament,
    currentTournamentAction,
  } = useTournamentStore();
  const [localJoining, setJoining] = useState(false);
  const [localJoinError, setJoinError] = useState<string | null>(null);
  const [localRecoveryRequired, setLocalRecoveryRequired] = useState(false);
  // App changes screen branches during a join. Recover the pending/error view
  // from the game store if this dialog remounts while that request is running.
  const joining = localJoining || (gameJoinInProgress && gameLastMatchId === readyCheck.nakamaMatchId);
  const joinError =
    localJoinError ||
    (phase === 'error' && readyCheck.nakamaMatchId ? getTournamentJoinErrorMessage(gameError, t) : null);
  const recoveryRequired =
    localRecoveryRequired ||
    (phase === 'error' && readyCheck.nakamaMatchId && isTournamentJoinRecoveryRequired(gameError));
  const [syncFailed, setSyncFailed] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  const confirmedRef = useRef<HTMLDivElement>(null);
  const attemptedRuntime = useRef<string | null>(null);
  const joiningRef = useRef(false);
  const mounted = useRef(true);
  const available = readyCheck.availability === 'ready';
  const finished = readyCheck.availability === 'finished';
  const tournamentName =
    currentTournament?.tournament.id === readyCheck.tournamentId
      ? currentTournament.tournament.name
      : currentTournamentAction?.tournamentId === readyCheck.tournamentId
        ? currentTournamentAction.tournamentName
        : null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Poll serially, including before the local player confirms, to recover missed
  // notifications and reflect pauses/no-shows without inventing a client deadline.
  useEffect(() => {
    let stopped = false;
    let busy = false;
    let failures = 0;
    let timer: number | undefined;
    const schedule = () => {
      if (stopped || document.hidden) return;
      const delay = Math.min(12000, 2500 * 2 ** failures);
      timer = window.setTimeout(() => void update(), delay * (0.85 + Math.random() * 0.3));
    };
    const update = async () => {
      window.clearTimeout(timer);
      if (stopped || busy || document.hidden) return;
      if (joiningRef.current) {
        schedule();
        return;
      }
      busy = true;
      let synced = false;
      try {
        synced = await refreshReadyCheck();
      } catch {
        // Keep the recovery dialog available when the network is interrupted.
      } finally {
        busy = false;
        if (!stopped) {
          failures = synced ? 0 : Math.min(3, failures + 1);
          setSyncFailed(!synced);
          schedule();
        }
      }
    };
    void update();
    document.addEventListener('visibilitychange', update);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [refreshReadyCheck]);

  // All notifications, confirmations and poll responses converge on this one
  // guarded join. A failed runtime is only retried by the explicit Retry button.
  useEffect(() => {
    const runtimeId = readyCheck.nakamaMatchId;
    if (
      !runtimeId ||
      runtimeId.startsWith('__starting__:') ||
      finished ||
      isReadyCancelling ||
      !['idle', 'selecting'].includes(phase) ||
      joiningRef.current ||
      attemptedRuntime.current === `${runtimeId}:${retry}`
    )
      return;
    attemptedRuntime.current = `${runtimeId}:${retry}`;
    joiningRef.current = true;
    void Promise.resolve()
      .then(async () => {
        if (!mounted.current || useTournamentStore.getState().readyCheck?.sessionId !== readyCheck.sessionId)
          return;
        setJoining(true);
        setJoinError(null);
        setLocalRecoveryRequired(false);
        await useGameStore
          .getState()
          .joinDirectMatch(runtimeId, undefined, { tournamentId: readyCheck.tournamentId });
      })
      .then(() => {
        if (useTournamentStore.getState().readyCheck?.sessionId === readyCheck.sessionId) {
          void cancelReadyCheck(true);
        }
      })
      .catch((error: unknown) => {
        if (mounted.current) {
          setLocalRecoveryRequired(isTournamentJoinRecoveryRequired(error));
          setJoinError(getTournamentJoinErrorMessage(error, t));
        }
      })
      .finally(() => {
        joiningRef.current = false;
        if (mounted.current) setJoining(false);
      });
  }, [
    readyCheck.nakamaMatchId,
    readyCheck.tournamentId,
    readyCheck.sessionId,
    finished,
    isReadyCancelling,
    phase,
    retry,
    cancelReadyCheck,
    t,
  ]);

  const showReady = available && !readyCheck.userReady && !readyCheck.nakamaMatchId && !finished;
  const close = () => {
    if (joiningRef.current || joining || isReadyCancelling) return;
    setCancelFailed(false);
    void cancelReadyCheck(!available || Boolean(readyCheck.nakamaMatchId)).then((closed) => {
      if (mounted.current && !closed && useTournamentStore.getState().actionError) setCancelFailed(true);
    });
  };
  useDialog({
    open: true,
    onClose: close,
    dialogRef,
    initialFocusRef,
  });
  useEffect(() => {
    if (!showReady && !dialogRef.current?.contains(document.activeElement)) {
      // A repeated Enter must not activate Cancel after confirmation.
      (confirmedRef.current ?? dialogRef.current)?.focus({ preventScroll: true });
    }
  }, [showReady]);

  const status = finished
    ? t('tournament2026.readyFinished', 'This round has moved on. Open the bracket for the latest result.')
    : readyCheck.availability === 'blocked'
      ? t('tournamentOps.readyBlocked')
    : readyCheck.availability === 'tiebreak_pending'
      ? t('tournamentDetail.waitingTiebreak', 'Your match is tied. The organizer must arrange a tiebreak before either player can advance.')
    : !available
      ? t(
          'tournament2026.readyPaused',
          'The tournament is paused. Your match will resume when the organizer restarts it.'
        )
      : joinError
        ? recoveryRequired
          ? t(
              'tournament2026.readyRecoveryRequired',
              'The organizer must recover this interrupted match.'
            )
          : t('tournament2026.readyConnectionRetry', 'Your match is ready. Retry to reconnect.')
        : joining || readyCheck.nakamaMatchId
          ? t('tournament2026.readyJoining', 'Connecting you to the match…')
          : readyCheck.userReady && readyCheck.opponentReady
            ? t('tournament2026.readyStarting', 'Both players are ready. Your match is starting…')
            : readyCheck.userReady
              ? t('tournament2026.readyWaiting', 'You are ready. Waiting for your opponent to confirm.')
              : t(
                  'tournament2026.readyHint',
                  'Confirm when you are ready. The match starts when both players are here.'
                );
  const error =
    (cancelFailed
      ? t(
          'tournament2026.readyCancelFailed',
          'Your readiness could not be cancelled. Retry, or close and return to this match later.'
        )
      : null) ||
    joinError ||
    (actionError
      ? isReadyConfirming
        ? null
        : t(
            'tournament2026.readyActionFailed',
            'Your last action could not be confirmed. Check your connection and try again.'
          )
      : null);
  const name = user?.displayName?.trim() || t('overlay.you');
  const opponentName = readyCheck.opponentName.trim() || t('overlay.opponent');

  return (
    <div className="arena tournament-ready-backdrop">
      <div
        className="tournament-ready"
        data-motion={motion ? 'enabled' : 'paused'}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tournament-ready-title"
        aria-describedby="tournament-ready-description"
        tabIndex={-1}
      >
        <header className="tournament-ready__header">
          <span>
            <BoltIcon size={16} />
            {t('tournament2026.readyEyebrow', 'Tournament match')}
          </span>
          {tournamentName && <p>{tournamentName}</p>}
        </header>
        <div className="tournament-ready__body">
          <h2 id="tournament-ready-title">{t('tournament2026.readyTitle', 'Your next challenge.')}</h2>
          <div className="tournament-ready__players">
            <ReadyPlayer
              name={name}
              src={user?.photoUrl}
              ready={readyCheck.userReady}
              label={t('overlay.you')}
              status={t(
                readyCheck.userReady ? 'tournament2026.playerReady' : 'tournament2026.playerNotReady',
                readyCheck.userReady ? 'Ready to play' : 'Not ready yet'
              )}
            />
            <div className="tournament-ready__versus" aria-hidden="true">
              <BoltIcon size={24} />
            </div>
            <ReadyPlayer
              name={opponentName}
              ready={readyCheck.opponentReady}
              opponent
              label={t('overlay.opponent')}
              status={t(
                readyCheck.opponentReady ? 'tournament2026.playerReady' : 'tournament2026.playerNotReady',
                readyCheck.opponentReady ? 'Ready to play' : 'Not ready yet'
              )}
            />
          </div>
          {error && available && !finished ? (
            <p id="tournament-ready-description" data-feedback="notice" className="tournament-ready__error" role="alert">{error}</p>
          ) : (
            <div className="tournament-ready__status" role="status">
              {readyCheck.userReady && available && !finished && !syncFailed && (
                <span className="tournament-ready__signal" aria-hidden="true"><i /><i /><i /></span>
              )}
              <p id="tournament-ready-description">{syncFailed && available && !finished
                ? t('tournament2026.readySyncFailed', 'Live updates paused. Reconnecting…') : status}</p>
            </div>
          )}
        </div>
        <footer className="tournament-ready__actions">
          {showReady && (
            <button
              ref={initialFocusRef}
              className="tournament-ready__button"
              disabled={!available || isReadyConfirming || isReadyCancelling || joining}
              onClick={() => {
                setJoinError(null);
                setLocalRecoveryRequired(false);
                void confirmReady();
              }}
            >
              {isReadyConfirming
                ? t('tournament2026.readyConfirming', 'Confirming…')
                : t('tournament2026.readyConfirm', 'I’m ready')}
              <CheckIcon size={20} />
            </button>
          )}
          {readyCheck.userReady && available && !finished && !readyCheck.nakamaMatchId && (
            <div ref={confirmedRef} tabIndex={-1} className="tournament-ready__confirmed">
              <CheckIcon size={20} />
              {t('tournament2026.playerReady')}
            </div>
          )}
          {joinError && readyCheck.nakamaMatchId && !recoveryRequired && (
            <button
              className="tournament-ready__button"
              disabled={joining || isReadyCancelling}
              onClick={() => {
                // A failed direct join enters the game error phase. Reset it
                // only on this explicit retry before requesting the same match.
                const game = useGameStore.getState();
                if (game.phase === 'error') game.returnToHome();
                clearActionError();
                setJoinError(null);
                setLocalRecoveryRequired(false);
                setRetry((value) => value + 1);
              }}
            >
              {t('tournament2026.readyRetry', 'Retry connection')}
            </button>
          )}
          <button
            className="tournament-ready__button tournament-ready__button--quiet"
            onClick={close}
            disabled={joining || isReadyCancelling}
          >
            {isReadyCancelling
              ? t('tournament2026.readyCancelling', 'Cancelling…')
              : finished
                ? t('tournament2026.readyBack', 'Close ready check')
                : !available || readyCheck.nakamaMatchId
                  ? t('overlay.dismiss')
                  : t('overlay.cancel')}
          </button>
          {cancelFailed && (
            <button
              className="tournament-ready__button tournament-ready__button--quiet"
              disabled={isReadyCancelling || joining}
              onClick={() => void cancelReadyCheck(true)}
            >
              {t('tournament2026.readyDismiss', 'Close without cancelling')}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function ReadyPlayer({
  name,
  src,
  ready,
  label,
  status,
  opponent = false,
}: {
  name: string;
  src?: string;
  ready: boolean;
  label: string;
  status: string;
  opponent?: boolean;
}) {
  return (
    <div
      className={'tournament-ready__player' + (opponent ? ' tournament-ready__player--opponent' : '')}
      data-ready={ready}
    >
      <span className="tournament-ready__portrait">
        <MatchAvatar name={name} src={src} />
        <TournamentReadyRing ready={ready} />
        {ready && (
          <span className="tournament-ready__check" aria-hidden="true">
            <VectorMotion kind="check" size={16} />
          </span>
        )}
      </span>
      <span className="tournament-ready__label">{label}</span>
      <strong>{name}</strong>
      <span className="tournament-ready__player-status">{status}</span>
    </div>
  );
}
