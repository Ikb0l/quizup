import { formatConductTime } from '../hooks/useRankedConduct';
import { useDialog } from '../hooks/useDialog';
import { MessageIcon } from '../components/ui/Icons';
import { VectorMotion } from '../components/ui/VectorMotion';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { getTournamentJoinErrorMessage } from '../components/tournament/joinErrors';
import {
  useGameStore,
  DISCONNECT_GRACE_MS,
  clearStoredMatch,
  loadStoredMatch,
  shouldSuppressTournamentRejoinPrompt,
  suppressTournamentRejoinPrompt,
} from '../stores/gameStore';
import { useNotificationStore } from '../stores/notificationStore';
import { useTournamentStore } from '../stores/tournamentStore';
import { useSettingsStore } from '../stores/settingsStore';
import { cn } from '../lib/utils/cn';
import nakama from '../shared/lib/nakama';
import { openSavedChallenge } from '../lib/saved-challenges';

export function ReconnectLeaveOverlay() {
  const { t } = useTranslation();
  const { phase, connectionState, manualReconnect, manualReconnectInProgress,
    manualReconnectError, lastDisconnectAt, matchId, lastMatchId, leftIntentionally,
    leavePromptOpen, closeLeavePrompt, confirmLeaveMatch, isSpectator, matchMode, matchConduct, leaveInProgress, handleMatchConduct } = useGameStore();
  const [now, setNow] = useState(Date.now);
  const dialogRef = useRef<HTMLDivElement>(null);
  const active = ['matched', 'countdown', 'round_intro', 'question', 'reveal'].includes(phase);
  const disconnected = active && (connectionState !== 'connected' || manualReconnectInProgress);
  const open = disconnected || (active && leavePromptOpen);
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
  useDialog({ open, onClose: closeLeavePrompt, dialogRef, closeOnEscape: !disconnected });
  if (!open) return null;
  const title = disconnected ? 'overlay.connectionLostTitle' : practice ? 'matchUi.leavePractice' : isSpectator ? 'overlay.leaveMatchTitle' : 'overlay.surrenderMatchTitle';
  const message = disconnected ? isSpectator ? 'overlay.reconnectSpectatorMessage' : 'overlay.reconnectPlayerMessage' : practice ? 'matchUi.leavePracticeHint' : isSpectator ? 'overlay.leaveSpectatorMessage' : 'overlay.surrenderPlayerMessage';
  return <div className="duel arena duel-dialog-backdrop">
    <div className="duel-dialog duel-dialog--recovery" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="match-recovery-title" aria-describedby="match-recovery-message" tabIndex={-1}>
      <div className="duel-dialog__header"><h2 id="match-recovery-title">{t(title)}</h2></div>
      <div className="duel-dialog__body">
        <p id="match-recovery-message">{t(message)}</p>
        {disconnected && lastDisconnectAt && <div className="duel-recovery-time"><span>{t('overlay.gracePeriod')}</span><strong>{formatConductTime(remainingMs)}</strong><progress max={Math.max(allowance, 1)} value={remainingMs} /></div>}
        {!isSpectator && conduct?.rated && <p className="duel-notice">{t('rankedConduct.leaveWarning', {minutes:Math.ceil(conduct.nextCooldownSeconds/60)})}</p>}
        {manualReconnectError && <p className="duel-notice" role="alert">{manualReconnectError.startsWith('rankedConduct.') ? t(manualReconnectError) : manualReconnectError}</p>}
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
  const readyCheckOpen = useTournamentStore((state) => Boolean(state.readyCheck));
  const { t } = useTranslation();
  const [preferStoredMatch] = useState(() => Boolean(loadStoredMatch()?.matchId));
  const [activeMatch, setActiveMatch] = useState<{
    tournamentId: string;
    tournamentName: string;
    matchId: string;
    nakamaMatchId: string;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [rejoinError, setRejoinError] = useState<string | null>(null);
  const [isRejoining, setIsRejoining] = useState(false);
  const { joinDirectMatch, phase, error: gameError, lastMatchId } = useGameStore();

  useEffect(() => {
    // Keep ownership stable after ResumeMatchPopup clears local storage on dismissal.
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
        if (disposed || loadStoredMatch()?.matchId) return;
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
  }, [preferStoredMatch]);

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
  if (preferStoredMatch || !activeMatch || dismissed || readyCheckOpen || !['idle', 'selecting', 'error'].includes(phase)) return null;
  const error = rejoinError || (phase === 'error' && lastMatchId === activeMatch.nakamaMatchId
    ? getTournamentJoinErrorMessage(gameError, t) : null);
  return <MatchResumeDialog title={t('overlay.activeMatchFoundTitle')}
    message={t('overlay.activeMatchInTournament')} detail={activeMatch.tournamentName} error={error}
    action={t(isRejoining ? 'matchUi.reconnecting' : 'overlay.rejoinMatch')}
    loading={isRejoining} onResume={() => void handleRejoin()} onDismiss={handleDismiss} />;
}

// Resume Match Popup - shows when app starts and a prior match is still stored
export function ResumeMatchPopup() {
  const readyCheckOpen = useTournamentStore((state) => Boolean(state.readyCheck));
  const { t } = useTranslation();
  const [isRejoining, setIsRejoining] = useState(false);
  const [storedMatch, setStoredMatch] = useState(() => loadStoredMatch());
  const [dismissed, setDismissed] = useState(false);
  const { joinDirectMatch } = useGameStore();
  const { phase } = useGameStore();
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

  // Dismiss when entering a match
  useEffect(() => {
    if (phase === 'idle' || phase === 'selecting') return;
    const dismissTimer = setTimeout(() => setDismissed(true), 0);
    return () => clearTimeout(dismissTimer);
  }, [phase]);

  const handleRejoin = async () => {
    if (!storedMatch?.matchId || isRejoining) return;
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
      clearStoredMatch();
      setStoredMatch(null);
      setDismissed(true);
    } finally {
      setIsRejoining(false);
    }
  };

  const handleDismiss = () => {
    if (storedMatch?.matchId) suppressTournamentRejoinPrompt(storedMatch.matchId);
    clearStoredMatch();
    setStoredMatch(null);
    setDismissed(true);
  };

  if (!storedMatch?.matchId || dismissed || readyCheckOpen || !['idle', 'selecting'].includes(phase)) return null;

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
        {error && <p className="duel-notice" role="alert">{error}</p>}
      </div>
      <div className="duel-dialog__footer">
        <button ref={initialFocusRef} className="duel-button duel-button--wide" disabled={loading} onClick={onResume}>{action}</button>
        <button className="duel-button duel-button--secondary duel-button--wide" disabled={loading} onClick={onDismiss}>{t('overlay.dismiss')}</button>
      </div>
    </div>
  </div>;
}

// Toast notification container - shows real-time notifications
export function ToastContainer() {
  const { toasts, removeToast } = useNotificationStore();
  const { t } = useTranslation();
  const systemReducedMotion = useReducedMotion();
  const configuredReducedMotion = useSettingsStore(state => state.settings.reducedMotion);
  const reducedMotion = systemReducedMotion || configuredReducedMotion;

  // Toast type colors
  const typeColors: Record<string, string> = {
    tournament_match_ready: 'bg-yellow-500/20 border-yellow-500/50',
    tournament_reminder_1h: 'bg-blue-500/20 border-blue-500/50',
    tournament_reminder_15m: 'bg-orange-500/20 border-orange-500/50',
    tournament_eliminated: 'bg-red-500/20 border-red-500/50',
    tournament_victory: 'bg-yellow-500/20 border-yellow-500/50',
    tournament_match_forfeit_win: 'bg-green-500/20 border-green-500/50',
    tournament_match_forfeit_loss: 'bg-red-500/20 border-red-500/50',
    tournament_ready_check: 'bg-teal-500/20 border-teal-500/50',
    friend_challenge: 'bg-orange-500/20 border-orange-500/50',
  };

  return (
    <div className="fixed top-4 right-4 z-[100] flex flex-col gap-2 max-w-xs w-[calc(100%_-_2rem)] pointer-events-none">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => {
          const saved = toast.type.startsWith('saved_challenge_');
          const paper = toast.type === 'direct_message' || saved;
          const variant = toast.type === 'saved_challenge_invitation' ? 'invitation' : toast.type === 'saved_challenge_reminder' ? 'reminder' : 'completed';
          const copy = { friendName: String(toast.data?.friendName || ''), topicName: String(toast.data?.topicName || '') };
          const challengeId = typeof toast.data?.challengeId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(toast.data.challengeId) ? toast.data.challengeId : null;
          return (
          <motion.div
            key={toast.id}
            role="status" aria-live="polite" aria-atomic="true"
            initial={{ opacity: 0, x: reducedMotion ? 0 : 100, scale: reducedMotion ? 1 : 0.9 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: reducedMotion ? 0 : 100, scale: reducedMotion ? 1 : 0.9 }}
            transition={reducedMotion ? { duration: 0 } : { type: 'spring', damping: 25, stiffness: 300 }}
            className={cn(
              'pointer-events-auto rounded-xl border backdrop-blur-lg p-4 shadow-lg',
              paper ? 'reference-paper bg-white border-slate-200 text-slate-900' : typeColors[toast.type] || 'bg-white/10 border-white/20'
            )}
          >
            <div className="flex items-start gap-3">
              <span className="text-2xl shrink-0" aria-hidden="true">{toast.type === 'direct_message' ? <MessageIcon className="w-6 h-6" /> : ['tournament_victory', 'tournament_match_forfeit_win'].includes(toast.type) ? <VectorMotion kind="trophy" size={28} /> : saved || ['tournament_match_ready', 'friend_challenge', 'tournament_ready_check'].includes(toast.type) ? <VectorMotion kind="connect" size={28} animateOnMount={false} /> : toast.icon}</span>
              <div className="flex-1 min-w-0">
                <h4 className={cn('font-semibold text-sm', paper ? 'text-slate-900' : 'text-white')}>{saved ? t('savedChallenge.' + variant + 'Title', copy) : toast.title}</h4>
                {(toast.body || saved) && (
                  <p className={cn('text-xs mt-0.5 line-clamp-2', paper ? 'text-slate-600' : 'text-text-secondary')}>{saved ? t('savedChallenge.' + variant + 'Body', copy) : toast.body}</p>
                )}
                {saved && challengeId && <button className="text-sm text-red-600 mt-2 min-h-11 font-semibold" onClick={() => { removeToast(toast.id); openSavedChallenge(challengeId); }}>{t('activity.open.challenge')}</button>}
              </div>
              <button
                onClick={() => removeToast(toast.id)}
                aria-label={t('common.close')}
                className={cn('flex min-h-11 min-w-11 -mr-2 -mt-2 items-center justify-center rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-current',
                  paper ? 'text-slate-600 hover:text-slate-900' : 'text-white/50 hover:text-white')}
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
