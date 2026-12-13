import { playerErrorText } from '../lib/player-feedback';
import { tournamentOperationsNotice } from '../components/activity/tournamentOperationsNotice';
import '../styles/notification-toasts.css';
import { formatConductTime } from '../hooks/useRankedConduct';
import { useDialog } from '../hooks/useDialog';
import { MessageIcon } from '../components/ui/Icons';
import { VectorMotion } from '../components/ui/VectorMotion';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { getTournamentJoinErrorMessage } from '../components/tournament/joinErrors';
import {
  useGameStore,
  DISCONNECT_GRACE_MS,
  clearStoredMatch,
  checkStoredMatchRecovery,
  type StoredMatchRecovery,
  loadStoredMatch,
  shouldSuppressTournamentRejoinPrompt,
  suppressTournamentRejoinPrompt,
} from '../stores/gameStore';
import { useNotificationStore } from '../stores/notificationStore';
import { useSavedChallengeStore } from '../stores/savedChallengeStore';
import { useTournamentStore } from '../stores/tournamentStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useAuthStore } from '../stores/authStore';
import nakama from '../shared/lib/nakama';
import { notificationDestination, type NotificationDestination } from '../components/activity/notificationDestination';
import { announcementLanguage } from '../../../lib/announcements';
import { announcementCopy } from '../components/announcements/copy';

export function ReconnectLeaveOverlay() {
  const open = useGameStore(state => ['matched', 'countdown', 'round_intro', 'question', 'reveal'].includes(state.phase)
    && (state.connectionState !== 'connected' || state.manualReconnectInProgress || state.leavePromptOpen));
  return open ? <ReconnectLeaveDialog /> : null;
}

function ReconnectLeaveDialog() {
  const { t } = useTranslation();
  const { phase, connectionState, manualReconnect, manualReconnectInProgress,
    manualReconnectError, lastDisconnectAt, matchId, lastMatchId, leftIntentionally,
    closeLeavePrompt, confirmLeaveMatch, isSpectator, matchMode, matchConduct, leaveInProgress, handleMatchConduct } = useGameStore(useShallow(state => ({
      phase: state.phase, connectionState: state.connectionState, manualReconnect: state.manualReconnect,
      manualReconnectInProgress: state.manualReconnectInProgress, manualReconnectError: state.manualReconnectError,
      lastDisconnectAt: state.lastDisconnectAt, matchId: state.matchId, lastMatchId: state.lastMatchId,
      leftIntentionally: state.leftIntentionally, closeLeavePrompt: state.closeLeavePrompt,
      confirmLeaveMatch: state.confirmLeaveMatch, isSpectator: state.isSpectator, matchMode: state.matchMode,
      matchConduct: state.matchConduct, leaveInProgress: state.leaveInProgress, handleMatchConduct: state.handleMatchConduct,
    })));
  const [now, setNow] = useState(Date.now);
  const dialogRef = useRef<HTMLDivElement>(null);
  const active = ['matched', 'countdown', 'round_intro', 'question', 'reveal'].includes(phase);
  const disconnected = active && (connectionState !== 'connected' || manualReconnectInProgress);
  const practice = matchMode === 'practice';
  const conduct = matchConduct?.matchId === matchId ? matchConduct : null;
  const allowance = conduct?.rated ? conduct.reconnectRemainingMs : DISCONNECT_GRACE_MS;
  const clockStart = conduct?.connected === false ? conduct.receivedAt : lastDisconnectAt;
  const remainingMs = clockStart ? Math.max(0, allowance - (now - clockStart)) : allowance;
  const expired = !!lastDisconnectAt && remainingMs <= 0;
  const canReconnect = !!lastDisconnectAt && !leftIntentionally && !!(matchId || lastMatchId);
  useEffect(() => {
    if (!disconnected) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [disconnected]);
  useEffect(() => {
    if (!disconnected || !matchId || isSpectator) return;
    let disposed = false;
    const refresh = () => {
      void nakama.matchControl('status', matchId).then(data => { if (!disposed) handleMatchConduct(data); }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [disconnected, matchId, isSpectator, handleMatchConduct]);
  useDialog({ open: true, onClose: closeLeavePrompt, dialogRef, closeOnEscape: !disconnected && !leaveInProgress });
  const title = disconnected ? 'overlay.connectionLostTitle' : practice ? 'matchUi.leavePractice' : isSpectator ? 'overlay.leaveMatchTitle' : 'overlay.surrenderMatchTitle';
  const message = disconnected ? isSpectator ? 'overlay.reconnectSpectatorMessage' : 'overlay.reconnectPlayerMessage' : practice ? 'matchUi.leavePracticeHint' : isSpectator ? 'overlay.leaveSpectatorMessage' : 'overlay.surrenderPlayerMessage';
  return <div className="duel arena duel-dialog-backdrop">
    <div className="duel-dialog duel-dialog--recovery" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="match-recovery-title" aria-describedby="match-recovery-message" tabIndex={-1}>
      <div className="duel-dialog__header"><h2 id="match-recovery-title">{t(title)}</h2></div>
      <div className="duel-dialog__body">
        <p id="match-recovery-message">{t(message)}</p>
        {disconnected && lastDisconnectAt && <div className="duel-recovery-time"><span>{t('overlay.gracePeriod')}</span><strong>{formatConductTime(remainingMs)}</strong><progress max={Math.max(allowance, 1)} value={remainingMs} /></div>}
        {!isSpectator && conduct?.rated && <p className="duel-notice">{t('rankedConduct.leaveWarning', {minutes:Math.ceil(conduct.nextCooldownSeconds/60)})}</p>}
        {manualReconnectError && <p className="duel-notice" data-feedback="notice" role="alert">{manualReconnectError.startsWith('rankedConduct.') ? t(manualReconnectError) : playerErrorText(t, manualReconnectError, 'match')}</p>}
        {disconnected && expired && !isSpectator && <p className="duel-notice" role="status">{t('overlay.graceExpired')}</p>}
        {disconnected && !canReconnect && !expired && <p className="duel-result-note">{t(isSpectator ? 'overlay.reconnectUnavailableSpectator' : 'overlay.reconnectUnavailablePlayer')}</p>}
      </div>
      <div className="duel-dialog__footer">
        <button className="duel-button duel-button--wide" disabled={leaveInProgress || (disconnected && (!canReconnect || manualReconnectInProgress))} onClick={() => disconnected ? void manualReconnect() : closeLeavePrompt()}>{t(disconnected ? manualReconnectInProgress ? 'matchUi.reconnecting' : 'overlay.reconnect' : 'overlay.returnToMatch')}</button>
        <button className="duel-button duel-button--secondary duel-button--wide" disabled={leaveInProgress} onClick={() => void confirmLeaveMatch()}>{t(practice || isSpectator ? 'game.leave' : 'game.surrender')}</button>
      </div>
    </div>
  </div>;
}

export { ReadyCheckOverlay } from './TournamentReadyOverlay';

// Saved match recovery owns the prompt when both local and server state exist.
export function ActiveMatchPopup() {
  const owner = useAuthStore(state => state.user?.userId || null);
  return owner ? <OwnedActiveMatchPopup key={owner} owner={owner}/> : null;
}

function OwnedActiveMatchPopup({ owner }: { owner: string }) {
  const readyCheckOpen = useTournamentStore((state) => Boolean(state.readyCheck));
  const { t } = useTranslation();
  useGameStore(state => state.lastMatchId);
  const preferStoredMatch = Boolean(loadStoredMatch(owner)?.matchId);
  const [activeMatch, setActiveMatch] = useState<{
    tournamentId: string;
    tournamentName: string;
    matchId: string;
    nakamaMatchId: string;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [rejoinError, setRejoinError] = useState<string | null>(null);
  const [isRejoining, setIsRejoining] = useState(false);
  const joinDirectMatch = useGameStore(state => state.joinDirectMatch);
  const canShow = useGameStore(state => ['idle', 'selecting', 'error'].includes(state.phase));
  const gameError = useGameStore(state => state.phase === 'error' && state.lastMatchId === activeMatch?.nakamaMatchId ? state.error : null);

  useEffect(() => {
    // Local recovery verifies its saved runtime first. Once a dead record is
    // cleared, a genuinely active tournament can still be discovered here.
    if (preferStoredMatch) return;
    let disposed = false;
    const checkActiveMatch = async () => {
      try {
        const data = await nakama.rpc<{
          hasActiveMatch: boolean;
          tournamentId?: string;
          tournamentName?: string;
          matchId?: string;
          nakamaMatchId?: string;
        }>('check_active_tournament_match', {});
        if (disposed || nakama.getSession()?.user_id !== owner || loadStoredMatch(owner)?.matchId) return;
        if (
          data.hasActiveMatch && data.nakamaMatchId && data.matchId && data.tournamentId
          && !data.nakamaMatchId.startsWith('__starting__:')
          && !shouldSuppressTournamentRejoinPrompt(data.matchId)
          && !shouldSuppressTournamentRejoinPrompt(data.nakamaMatchId)
        ) {
          setActiveMatch({ tournamentId: data.tournamentId, tournamentName: data.tournamentName || '',
            matchId: data.matchId, nakamaMatchId: data.nakamaMatchId });
        }
      } catch (error) {
        console.error('Error checking for active tournament match:', error);
      }
    };
    void checkActiveMatch();
    return () => { disposed = true; };
  }, [preferStoredMatch, owner]);

  const handleRejoin = async () => {
    if (!activeMatch || isRejoining || useGameStore.getState().matchJoinInProgress) return;
    setRejoinError(null);
    setIsRejoining(true);
    try {
      if (useGameStore.getState().phase === 'error') useGameStore.getState().returnToHome();
      await joinDirectMatch(activeMatch.nakamaMatchId, undefined, { tournamentId: activeMatch.tournamentId });
      setDismissed(true);
    } catch (error) {
      setRejoinError(getTournamentJoinErrorMessage(error, t));
    } finally {
      setIsRejoining(false);
    }
  };
  const handleDismiss = () => {
    if (activeMatch) suppressTournamentRejoinPrompt(activeMatch.nakamaMatchId);
    setDismissed(true);
  };
  if (preferStoredMatch || !activeMatch || dismissed || readyCheckOpen || !canShow) return null;
  const error = rejoinError || (gameError ? getTournamentJoinErrorMessage(gameError, t) : null);
  return <MatchResumeDialog title={t('overlay.activeMatchFoundTitle')}
    message={t('overlay.activeMatchInTournament')} detail={activeMatch.tournamentName} error={error}
    action={t(isRejoining ? 'matchUi.reconnecting' : 'overlay.rejoinMatch')}
    loading={isRejoining} onResume={() => void handleRejoin()} onDismiss={handleDismiss} />;
}

// Resume Match Popup - shows when app starts and a prior match is still stored
export function ResumeMatchPopup() {
  const owner = useAuthStore(state => state.user?.userId || null);
  return owner ? <OwnedResumeMatchPopup key={owner} owner={owner}/> : null;
}

function OwnedResumeMatchPopup({ owner }: { owner: string }) {
  const readyCheckOpen = useTournamentStore((state) => Boolean(state.readyCheck));
  const { t } = useTranslation();
  const [isRejoining, setIsRejoining] = useState(false);
  const [recovery, setRecovery] = useState<StoredMatchRecovery>({ match: null, status: 'none' });
  const [checking, setChecking] = useState(true);
  const request = useRef(0);
  const mounted = useRef(true);
  const [dismissed, setDismissed] = useState(false);
  const joinDirectMatch = useGameStore(state => state.joinDirectMatch);
  const canShow = useGameStore(state => state.phase === 'idle' || state.phase === 'selecting');
  const storedMatch = recovery.match;
  const isSpectatorResume = (() => {
    const metadata = storedMatch?.metadata;
    if (!metadata || typeof metadata !== 'object') return false;
    const role = (metadata as { role?: unknown }).role;
    const spectator = (metadata as { spectator?: unknown }).spectator;
    return (
      role === 'spectator' ||
      spectator === true ||
      spectator === 'true' ||
      spectator === '1' ||
      spectator === 1
    );
  })();

  useEffect(() => {
    mounted.current = true;
    const check = () => {
      const id = ++request.current;
      if (canShow) void checkStoredMatchRecovery(owner).then(result => {
        if (!mounted.current || id !== request.current) return;
        setRecovery(result); setChecking(false); setDismissed(false);
      });
    };
    check();
    // Cancellation can deliver a *new* assignment after Home mounts. Clearing
    // an ID when Check result succeeds must not supersede that same request.
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (canShow && state.lastMatchId && state.lastMatchId !== previous.lastMatchId
        && !state.matchJoinInProgress && !state.leftIntentionally) check();
    });
    return () => { mounted.current = false; unsubscribe(); };
  }, [canShow, owner]);

  const checkAgain = async () => {
    if (checking) return;
    const id = ++request.current, matchId = storedMatch?.matchId;
    setChecking(true);
    const result = await checkStoredMatchRecovery(owner);
    if (!mounted.current || id !== request.current || nakama.getSession()?.user_id !== owner) return;
    setRecovery(result); setChecking(false);
    // Only an explicit result check opens Results; sign-in never resurrects an
    // already finished game just because a local recovery record survived.
    if (recovery.status === 'pending' && result.result && matchId) {
      useGameStore.setState({ matchId, lastMatchMetadata: storedMatch?.metadata || null });
      useGameStore.getState().handleMatchEnd(result.result);
    }
  };

  const handleRejoin = async () => {
    if (!storedMatch?.matchId || isRejoining || recovery.status !== 'active' || nakama.getSession()?.user_id !== owner) return;
    setIsRejoining(true);
    try {
      await joinDirectMatch(
        storedMatch.matchId,
        storedMatch.token || undefined,
        { spectator: isSpectatorResume, tournamentId: typeof storedMatch.metadata?.tournamentId === 'string' ? storedMatch.metadata.tournamentId : undefined }
      );
      setDismissed(true);
    } catch (error) {
      console.error('Error rejoining stored match:', error);
      // The game error screen owns retry; transient failures retain the record.
      setDismissed(true);
    } finally {
      setIsRejoining(false);
    }
  };

  const handleDismiss = () => {
    const current = loadStoredMatch(owner);
    if (storedMatch && current?.matchId === storedMatch.matchId && current.savedAt === storedMatch.savedAt) {
      suppressTournamentRejoinPrompt(storedMatch.matchId);
      clearStoredMatch();
    }
    setRecovery({ match: null, status: 'none' });
    setDismissed(true);
  };

  const latest = loadStoredMatch(owner);
  if (!storedMatch?.matchId || latest?.matchId !== storedMatch.matchId || latest.savedAt !== storedMatch.savedAt || dismissed || readyCheckOpen || !canShow) return null;

  if (recovery.status === 'unknown' || recovery.status === 'pending') return <MatchResumeDialog
    title={t(recovery.status === 'pending' ? 'overlay.pendingResultTitle' : 'overlay.recoveryCheckTitle')}
    message={t(recovery.status === 'pending' ? 'overlay.pendingResultMessage' : 'overlay.recoveryCheckMessage')}
    action={t(checking ? 'overlay.recoveryChecking' : recovery.status === 'pending' ? 'overlay.checkResult' : 'overlay.checkAgain')}
    loading={checking} onResume={() => void checkAgain()} onDismiss={handleDismiss}/>;

  return <MatchResumeDialog title={t(isSpectatorResume ? 'overlay.resumeSpectatingTitle' : 'overlay.resumeMatchTitle')}
    message={t(isSpectatorResume ? 'overlay.resumeSpectatingMessage' : 'overlay.resumeMatchMessage')}
    action={t(isRejoining ? 'matchUi.reconnecting' : isSpectatorResume ? 'overlay.resumeWatching' : 'overlay.rejoinMatch')}
    loading={isRejoining} onResume={() => void handleRejoin()} onDismiss={handleDismiss} />;
}

function MatchResumeDialog({ title, message, detail, error, action, loading, onResume, onDismiss }: {
  title: string; message: string; detail?: string; error?: string | null; action: string;
  loading: boolean; onResume: () => void; onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  useDialog({ open: true, onClose: () => { if (!loading) onDismiss(); }, dialogRef, initialFocusRef });
  return <div className="duel arena duel-dialog-backdrop">
    <div className="duel-dialog duel-dialog--recovery" ref={dialogRef} role="dialog" aria-modal="true"
      aria-labelledby="match-resume-title" aria-describedby="match-resume-message" tabIndex={-1}>
      <div className="duel-dialog__header"><h2 id="match-resume-title">{title}</h2></div>
      <div className="duel-dialog__body">
        <p id="match-resume-message">{message}</p>
        {detail && <p className="duel-result-note">{detail}</p>}
        {error && <p className="duel-notice" data-feedback="notice" role="alert">{error}</p>}
      </div>
      <div className="duel-dialog__footer">
        <button ref={initialFocusRef} className="duel-button duel-button--wide" disabled={loading} onClick={onResume}>{action}</button>
        <button className="duel-button duel-button--secondary duel-button--wide" disabled={loading} onClick={onDismiss}>{t('overlay.dismiss')}</button>
      </div>
    </div>
  </div>;
}

// Toast notification container - shows real-time notifications
export function ToastContainer({ onNavigate }: { onNavigate: (destination: NotificationDestination) => void }) {
  const { toasts, removeToast } = useNotificationStore();
  const { t, i18n } = useTranslation();
  const systemReducedMotion = useReducedMotion();
  const configuredReducedMotion = useSettingsStore(state => state.settings.reducedMotion);
  const reducedMotion = systemReducedMotion || configuredReducedMotion;
  const timedMatch = useGameStore(state =>
    ['matched', 'joining_rematch', 'countdown', 'round_intro', 'question', 'reveal'].includes(state.phase));
  const savedRound = useSavedChallengeStore(state => state.playingId);
  // Keep the inbox and its normal expiry timers intact. Unmount the overlay
  // immediately, including any exit animation, when the clock takes over.
  if (timedMatch || savedRound) return null;

  return (
    <div className="notification-toasts">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => {
          const saved = toast.type.startsWith('saved_challenge_');
          const variant = toast.type === 'saved_challenge_invitation' ? 'invitation' : toast.type === 'saved_challenge_reminder' ? 'reminder' : 'completed';
          const copy = { friendName: String(toast.data?.friendName || ''), topicName: String(toast.data?.topicName || '') };
          const championshipReminder = toast.type === 'season_championship_reminder';
          const championship = championshipReminder || toast.type === 'season_championship_invitation';
          const operationsCopy = tournamentOperationsNotice(t, toast.data, toast.body || '');
                    const displayTitle = operationsCopy ? operationsCopy.title : championship ? t(championshipReminder ? 'championship.reminderNotificationTitle' : toast.data?.titleKey === 'championship.promotionNotificationTitle' ? 'championship.promotionNotificationTitle' : 'championship.invitationNotificationTitle') : saved ? t('savedChallenge.' + variant + 'Title', copy) : toast.title;
          const displayBody = operationsCopy ? operationsCopy.body : championship ? t(championshipReminder ? 'championship.reminderNotificationBody' : toast.data?.bodyKey === 'championship.promotionNotificationBody' ? 'championship.promotionNotificationBody' : 'championship.invitationNotificationBody') : saved ? t('savedChallenge.' + variant + 'Body', copy) : toast.body;
          const target = notificationDestination({ type: toast.type, data: toast.data || null, actionUrl: null });
          const destinationLabel = target?.kind === 'announcement' ? announcementCopy[announcementLanguage(i18n.language)].read : target ? t('activity.open.' + target.kind) : '';
          return (
          <motion.div
            key={toast.id}
            role="status" aria-live="polite" aria-atomic="true"
            initial={{ opacity: 0, x: reducedMotion ? 0 : 100, scale: reducedMotion ? 1 : 0.9 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: reducedMotion ? 0 : 100, scale: reducedMotion ? 1 : 0.9 }}
            transition={reducedMotion ? { duration: 0 } : { type: 'spring', damping: 25, stiffness: 300 }}
            className="notification-toast reference-paper"
          >
            <div className="flex items-start gap-3">
              <span className="text-2xl shrink-0" aria-hidden="true">{toast.type === 'direct_message' ? <MessageIcon className="w-6 h-6" /> : ['tournament_victory', 'tournament_match_forfeit_win'].includes(toast.type) ? <VectorMotion kind="trophy" size={28} /> : saved || ['tournament_match_ready', 'friend_challenge', 'tournament_ready_check'].includes(toast.type) ? <VectorMotion kind="connect" size={28} animateOnMount={false} /> : toast.icon}</span>
              <button className="notification-toast__open" disabled={!target}
                aria-label={target ? destinationLabel + ': ' + displayTitle : undefined}
                onClick={() => { if (target) { removeToast(toast.id); onNavigate(target); } }}>
                <span className="notification-toast__title">{displayTitle}</span>
                {displayBody && (
                  <span className="notification-toast__body">{displayBody}</span>
                )}
                {target && <span className="notification-toast__action">{destinationLabel}</span>}
              </button>
              <button
                onClick={() => removeToast(toast.id)}
                aria-label={t('common.close')}
                className="notification-toast__close"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </motion.div>
        ); })}
      </AnimatePresence>
    </div>
  );
}
