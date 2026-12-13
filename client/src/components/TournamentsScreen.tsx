import { playerErrorText } from '../lib/player-feedback';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useTournamentStore, type CurrentTournamentAction, type Tournament } from '../stores/tournamentStore';
import { useAuthStore } from '../stores/authStore';
import { useGameStore } from '../stores/gameStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { DiscoveryHeader } from './discovery/DiscoveryUI';
import { PlayerPortrait, SocialDialog } from './social/SocialUI';
import { BoltIcon, CalendarIcon, CheckIcon, ChevronRightIcon, TrophyIcon, UsersIcon } from './ui/Icons';
import {
  canRegisterForTournament,
  canJoinTournamentWaitlist,
  canWithdrawFromTournament,
  getTournamentAdmissionHint,
  getTournamentPrimaryAction,
  isCurrentTournament,
  getTournamentCapacityPercent,
  getTournamentFormatLabel,
  getTournamentFormatLabelKey,
  getTournamentStatusPresentation,
  isTournamentEligibleForMmr,
  isTournamentFull,
} from './tournament/viewModels';
import { getTournamentJoinErrorMessage } from './tournament/joinErrors';
import {
  getTournamentCurrentActionButtonLabel,
  getTournamentCurrentActionDescription,
  getTournamentCurrentActionLabel,
} from './tournament/currentActionCopy';
import '../styles/tournament-list.css';
import { TournamentCup } from './tournament/TournamentMotion';
import { VectorMotion } from './ui/VectorMotion';

interface TournamentsScreenProps {
  onBack: () => void;
  onViewTournament?: (tournamentId: string) => void;
}
type TournamentFilter =
  '' | 'registration' | 'upcoming' | 'in_progress' | 'paused' | 'completed' | 'cancelled';
type TournamentView = 'now' | 'browse' | 'results';
const FILTERS: TournamentFilter[] = [
  '',
  'registration',
  'upcoming',
  'in_progress',
  'paused',
  'completed',
  'cancelled',
];

function readListLocation(): { view: TournamentView; status: TournamentFilter } {
  const query = new URLSearchParams(window.location.hash.split('?')[1]);
  const view = query.get('view');
  const status = query.get('status') as TournamentFilter;
  return {
    view: view === 'now' || view === 'results' ? view : 'browse',
    status: FILTERS.includes(status) ? status : '',
  };
}

function formatDate(value: string, language: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  };
  const formatter = new Intl.DateTimeFormat(language, options);
  // Some embedded browsers have a partial Uzbek ICU table and return placeholders such as M09.
  const missingMonthName = formatter
    .formatToParts(date)
    .some((part) => part.type === 'month' && /^M\d+$/.test(part.value));
  return missingMonthName
    ? new Intl.DateTimeFormat(language, { ...options, month: '2-digit' }).format(date)
    : formatter.format(date);
}

function TournamentRow({
  tournament,
  userMmr,
  busy,
  pending,
  onRegister,
  onWithdraw,
  onView,
  actionLabel,
  onAction,
}: {
  tournament: Tournament;
  userMmr: number;
  busy: boolean;
  pending: 'register' | 'withdraw' | null;
  onRegister: () => void;
  onWithdraw: () => void;
  onView: () => void;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const categories = useCategoryStore((state) => state.categories);
  const startsAtLabel = useMemo(() => formatDate(tournament.tournamentStart, i18n.language), [tournament.tournamentStart, i18n.language]);
  const topic = categories.find((category) => category.id === tournament.category);
  const status = getTournamentStatusPresentation(tournament.status);
  const canJoin = canRegisterForTournament(tournament, userMmr);
  const canWaitlist = canJoinTournamentWaitlist(tournament, userMmr);
  const canWithdraw = canWithdrawFromTournament(tournament);
  const eligible = isTournamentEligibleForMmr(tournament, userMmr);
  const full = isTournamentFull(tournament);
  const count = tournament.registeredCount ?? tournament.participantCount;
  const capacity = getTournamentCapacityPercent(count, tournament.bracketSize);
  const formatKey = getTournamentFormatLabelKey(tournament.format);
  const format = formatKey ? t(formatKey) : getTournamentFormatLabel(tournament.format);
  const winner = tournament.participantStatus === 'winner' || tournament.finalPlacement === 1;
  const primary = getTournamentPrimaryAction(tournament, userMmr);
  const admissionHint = getTournamentAdmissionHint(tournament);
  let joinHint: string | undefined;
  if (admissionHint && !tournament.isRegistered && !tournament.waitlistPosition && ['upcoming', 'registration'].includes(tournament.status)) {
    joinHint = t(admissionHint);
  } else if (!tournament.isRegistered && !tournament.waitlistPosition && tournament.status === 'registration' && !canJoin && !canWaitlist) {
    joinHint = tournament.registrationAvailable === false
      ? t('tournament2026.registrationUnavailable', 'Registration is not open right now.')
      : !eligible
        ? t('tournaments.eligibility.outOfRange', { min: tournament.minMmr, max: tournament.maxMmr })
      : full
        ? t('tournaments.eligibility.full', 'Bracket is full for this tournament.')
        : t('tournament2026.registrationUnavailable', 'Registration is not open right now.');
  }
  return (
    <article className={'tournament-row' + (winner ? ' tournament-row--winner' : '')}>
      <div className={'tournament-row__emblem tournament-row__emblem--' + status.tone} aria-hidden="true">
        {winner ? (
          <TournamentCup size={28} champion />
        ) : tournament.status === 'in_progress' ? (
          <BoltIcon size={28} />
        ) : (
          <TournamentCup size={25} />
        )}
      </div>
      <div className="tournament-row__body">
        <div className="tournament-row__kicker">
          <span>
            {topic?.name ||
              (tournament.category
                ? t('tournament2026.topicTournament', 'Topic tournament')
                : t('tournament2026.allTopics', 'All topics'))}
          </span>
          <span className={'tournament-list-status tournament-list-status--' + status.tone}>
            <i aria-hidden="true" />
            {t(status.labelKey, status.fallbackLabel)}
          </span>
        </div>
        <h3>
          <button onClick={onView}>
            {tournament.name}
          </button>
        </h3>
        <div className="tournament-row__meta">
          <span>
            <CalendarIcon size={15} />
            <time dateTime={tournament.tournamentStart}>
              {startsAtLabel}
            </time>
          </span>
          <span>{format}</span>
          {tournament.bankPolicy === 'ordinary' && <span>{t('tournaments.ordinaryBankLabel')}</span>}
          {(tournament.minMmr > 0 || tournament.maxMmr < 10000) && <span>
            {tournament.minMmr}–{tournament.maxMmr} {t('tournaments.meta.mmr', 'MMR')}
          </span>}
        </div>
        <div className="tournament-row__capacity">
          <span>
            <UsersIcon size={15} />
            {t('tournament2026.placesFilled', {
              count,
              total: tournament.bracketSize,
              defaultValue: '{{count}} / {{total}} places filled',
            })}
          </span>
          <span className="tournament-row__capacity-track" aria-hidden="true">
            <span style={{ transform: `scaleX(${capacity / 100})` }} />
          </span>
        </div>
        {(canJoin || canWaitlist) && tournament.registrationEnd && !tournament.isRegistered && (
          <p className="tournament-row__deadline">{t('tournament2026.registrationCloses')}{' '}
            <time dateTime={tournament.registrationEnd}>{formatDate(tournament.registrationEnd, i18n.language)}</time>
          </p>
        )}
        {tournament.isRegistered && (
          <p
            className={
              'tournament-row__registration' + (winner ? ' tournament-row__registration--winner' : '')
            }
          >
            {winner ? <TournamentCup size={16} champion /> : <VectorMotion kind="check" size={16} />}
            {winner
              ? t('tournaments.badges.champion', 'Champion')
              : tournament.participantStatus
                ? t(
                    `tournaments.participantStatus.${tournament.participantStatus}`,
                    tournament.participantStatus.replace(/_/g, ' ')
                  )
                : t('tournaments.badges.registered', 'Registered')}
            {tournament.finalPlacement != null && (
              <span>
                {t('tournaments.finalPlacement', {
                  placement: tournament.finalPlacement,
                  defaultValue: 'Final placement #{{placement}}',
                })}
              </span>
            )}
          </p>
        )}
        {Boolean(tournament.waitlistPosition) && (
          <p className="tournament-row__registration">
            {t('tournaments.waitlist.position', { position: tournament.waitlistPosition, defaultValue: 'Waitlist position #{{position}}' })}
          </p>
        )}
        {joinHint && <p className="tournament-row__hint">{joinHint}</p>}
        <div className="tournament-row__actions">
          {canJoin || canWaitlist ? (
            <button className="tournament-list-button" disabled={busy} onClick={onRegister}>
              {pending === 'register'
                ? t('tournaments.actions.joining', 'Joining...')
                : primary.labelKey === 'tournaments.actions.register'
                  ? t('tournament2026.joinTournament', 'Join tournament')
                  : t(primary.labelKey, primary.fallbackLabel)}
            </button>
          ) : (
            <button
              className={'tournament-list-button' + (actionLabel ? '' : ' tournament-list-button--secondary')}
              disabled={busy && !!actionLabel}
              onClick={onAction || onView}
            >
              {actionLabel || t(primary.labelKey, primary.fallbackLabel)}
            </button>
          )}
          {(canJoin || canWaitlist) && (
            <button className="tournament-list-link" onClick={onView}>
              {t('tournaments.actions.viewDetails', 'View details')}
            </button>
          )}
          {canWithdraw && (
            <button className="tournament-list-link" disabled={busy} onClick={onWithdraw}>
              {pending === 'withdraw'
                ? t('tournaments.actions.withdrawing', 'Withdrawing...')
                : tournament.waitlistPosition
                  ? t('tournaments.actions.leaveWaitlist', 'Leave waitlist')
                  : t('tournaments.actions.withdraw', 'Withdraw')}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export function TournamentsScreen({ onBack, onViewTournament }: TournamentsScreenProps) {
  const { t } = useTranslation();
  const userMmr = useAuthStore((state) => state.user?.profile?.mmr ?? 1000);
  const {
    tournaments,
    hasMoreTournaments,
    isLoadingMoreTournaments,
    tournamentPageError,
    myTournaments,
    myResults,
    hasMoreMyResults,
    isLoadingMoreMyResults,
    myResultsError,
    spectatorMatches,
    spectatorError,
    error,
    myTournamentsError,
    actionError,
    isActionLoading,
    currentTournamentAction,
    clearActionError,
    fetchTournaments,
    loadMoreTournaments,
    fetchMyTournaments,
    fetchMyResults,
    loadMoreMyResults,
    fetchCurrentTournamentAction,
    fetchSpectatorMatches,
    registerForTournament,
    withdrawFromTournament,
    initiateReadyCheck,
    startTournamentMatch,
  } = useTournamentStore(useShallow(state => ({
    tournaments: state.tournaments,
    hasMoreTournaments: state.hasMoreTournaments,
    isLoadingMoreTournaments: state.isLoadingMoreTournaments,
    tournamentPageError: state.tournamentPageError,
    myTournaments: state.myTournaments,
    myResults: state.myResults,
    hasMoreMyResults: state.hasMoreMyResults,
    isLoadingMoreMyResults: state.isLoadingMoreMyResults,
    myResultsError: state.myResultsError,
    spectatorMatches: state.spectatorMatches,
    spectatorError: state.spectatorError,
    error: state.error,
    myTournamentsError: state.myTournamentsError,
    actionError: state.actionError,
    isActionLoading: state.isActionLoading,
    currentTournamentAction: state.currentTournamentAction,
    clearActionError: state.clearActionError,
    fetchTournaments: state.fetchTournaments,
    loadMoreTournaments: state.loadMoreTournaments,
    fetchMyTournaments: state.fetchMyTournaments,
    fetchMyResults: state.fetchMyResults,
    loadMoreMyResults: state.loadMoreMyResults,
    fetchCurrentTournamentAction: state.fetchCurrentTournamentAction,
    fetchSpectatorMatches: state.fetchSpectatorMatches,
    registerForTournament: state.registerForTournament,
    withdrawFromTournament: state.withdrawFromTournament,
    initiateReadyCheck: state.initiateReadyCheck,
    startTournamentMatch: state.startTournamentMatch,
  })));
  const joinDirectMatch = useGameStore((state) => state.joinDirectMatch);
  const [location, setLocation] = useState(readListLocation);
  const { view, status } = location;
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<{ id: string; action: 'register' | 'withdraw' } | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [withdrawConfirm, setWithdrawConfirm] = useState<Tournament | null>(null);
  const actionLock = useRef(false);
  const request = useRef(0);
  const listId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const refresh = useCallback(
    async (background = false) => {
      const requestId = ++request.current;
      if (!background) setLoading(true);
      await Promise.allSettled([
        fetchTournaments(view === 'browse' ? status || undefined : undefined, { background }),
        fetchMyTournaments({ background }),
        ...(view === 'results' ? [fetchMyResults({ background })] : []),
        fetchCurrentTournamentAction({ background }),
        fetchSpectatorMatches({ background }),
      ]);
      if (requestId === request.current) setLoading(false);
    },
    [fetchTournaments, fetchMyTournaments, fetchMyResults, fetchCurrentTournamentAction, fetchSpectatorMatches, view, status]
  );

  useEffect(() => {
    const sync = () => setLocation(readListLocation());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);
  useEffect(() => {
    const [path, search] = window.location.hash.split('?');
    if (path !== '#/tournaments') return;
    const query = new URLSearchParams(search);
    query.set('view', view);
    if (status) query.set('status', status);
    else query.delete('status');
    window.history.replaceState(window.history.state, '', `${path}?${query}`);
  }, [view, status]);
  useEffect(() => {
    void refresh();
    const backgroundRefresh = () => {
      if (document.visibilityState === 'visible') void refresh(true);
    };
    const interval = window.setInterval(backgroundRefresh, 12000);
    document.addEventListener('visibilitychange', backgroundRefresh);
    window.addEventListener('focus', backgroundRefresh);
    const invalidateRequests = () => {
      request.current += 1;
    };
    return () => {
      invalidateRequests();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', backgroundRefresh);
      window.removeEventListener('focus', backgroundRefresh);
    };
  }, [refresh]);

  const action =
    currentTournamentAction?.kind && !['none', 'view_results'].includes(currentTournamentAction.kind)
      ? currentTournamentAction
      : null;
  const currentEvent = [...myTournaments, ...tournaments].find((event) => event.id === action?.tournamentId);
  const nowTournaments = useMemo(() => {
    const mine = myTournaments.filter(isCurrentTournament);
    const ordered = action && currentEvent ? [currentEvent, ...mine] : mine;
    return ordered.filter(
      (event, index) => ordered.findIndex((candidate) => candidate.id === event.id) === index
    );
  }, [myTournaments, action, currentEvent]);
  const resultTournaments = myResults;
  const browseTournaments = status
    ? tournaments.filter((event) => event.status === status)
    : tournaments.filter((event) => !['completed', 'cancelled'].includes(event.status));
  const displayed =
    view === 'now' ? nowTournaments : view === 'results' ? resultTournaments : browseTournaments;
  const listError = view === 'browse' ? error : view === 'results' ? myResultsError : myTournamentsError;
  const hasLivePanel = spectatorMatches.length > 0 || !!spectatorError;
  const scrollRef = useScreenScroll(`tournaments:${view}:${status}`);
  const busy = isActionLoading || !!pending || !!joining;
  const openEvent = (id: string) => onViewTournament?.(id);

  const register = async (event: Tournament) => {
    if (actionLock.current || isActionLoading) return;
    actionLock.current = true;
    clearActionError();
    setLocalError(null);
    setNotice(null);
    setPending({ id: event.id, action: 'register' });
    try {
      const outcome = await registerForTournament(event.id);
      if (outcome) {
        setNotice(
          t(outcome === 'waitlisted' ? 'tournaments.waitlist.joinedNotice' : 'tournament2026.joinedNotice', {
            name: event.name,
            defaultValue: outcome === 'waitlisted' ? 'You joined the waitlist for {{name}}.' : 'You’re registered for {{name}}.',
          })
        );
        void refresh(true);
      } else {
        const failure = useTournamentStore.getState().actionError;
        if (failure) setLocalError(playerErrorText(t, failure, 'enter'));
      }
    } finally {
      actionLock.current = false;
      setPending(null);
    }
  };
  const withdraw = async () => {
    if (!withdrawConfirm || actionLock.current || isActionLoading) return;
    const event = withdrawConfirm;
    actionLock.current = true;
    clearActionError();
    setLocalError(null);
    setNotice(null);
    setPending({ id: event.id, action: 'withdraw' });
    try {
      if (await withdrawFromTournament(event.id)) {
        setWithdrawConfirm(null);
        setNotice(
          t(event.waitlistPosition ? 'tournaments.waitlist.leftNotice' : 'tournament2026.withdrawnNotice', {
            name: event.name,
            defaultValue: event.waitlistPosition ? 'You left the waitlist for {{name}}.' : 'You’ve withdrawn from {{name}}.',
          })
        );
        void refresh(true);
      }
    } finally {
      actionLock.current = false;
      setPending(null);
    }
  };
  const join = async (matchId: string, spectator = false, tournamentId?: string) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setJoining(matchId);
    setLocalError(null);
    clearActionError();
    try {
      await joinDirectMatch(matchId, undefined, { spectator, tournamentId });
    } catch (joinError) {
      setLocalError(getTournamentJoinErrorMessage(joinError, t, spectator ? 'watch' : 'play'));
      void refresh(true);
    } finally {
      actionLock.current = false;
      setJoining(null);
    }
  };
  const runCurrentAction = async (currentAction: CurrentTournamentAction) => {
    if (!currentAction.tournamentId || actionLock.current) return;
    if ((currentAction.kind === 'ready_up' || currentAction.kind === 'rejoin_match') && currentAction.matchId) {
      clearActionError();
      setLocalError(null);
      initiateReadyCheck(
        currentAction.tournamentId,
        currentAction.matchId,
        currentAction.opponentName || t('tournaments.opponent', 'Opponent')
      );
      return;
    }
    if (currentAction.kind === 'play_match' && currentAction.matchId) {
      actionLock.current = true;
      setJoining(currentAction.matchId);
      setLocalError(null);
      clearActionError();
      try {
        const runtimeId = await startTournamentMatch(currentAction.tournamentId, currentAction.matchId);
        if (runtimeId)
          await joinDirectMatch(runtimeId, undefined, { tournamentId: currentAction.tournamentId });
      } catch (joinError) {
        setLocalError(
          getTournamentJoinErrorMessage(joinError, t, 'play', {
            participantStatus: currentAction.participantStatus,
            finalPlacement: currentAction.finalPlacement,
            roundNumber: currentAction.roundNumber,
            totalPlayers: currentEvent?.bracketSize || null,
          })
        );
        void refresh(true);
      } finally {
        actionLock.current = false;
        setJoining(null);
      }
      return;
    }
    openEvent(currentAction.tournamentId);
  };

  const modes = [
    { id: 'browse' as const, label: t('tournamentLobby.discover', 'Discover') },
    { id: 'now' as const, label: t('tournamentLobby.myTournaments', 'My tournaments') },
    { id: 'results' as const, label: t('tournaments.views.results', 'Results') },
  ];
  const filterLabels: Record<TournamentFilter, string> = {
    '': t('tournament2026.activeEvents', 'Active events'),
    registration: t('tournaments.filters.registration', 'Open'),
    upcoming: t('tournaments.filters.upcoming', 'Upcoming'),
    in_progress: t('tournaments.filters.in_progress', 'Live'),
    paused: t('tournaments.filters.paused', 'Paused'),
    completed: t('tournaments.filters.completed', 'Finished'),
    cancelled: t('tournaments.filters.cancelled', 'Cancelled'),
  };
  const emptyTitle =
    view === 'now'
      ? t('tournaments.empty.nowTitle')
      : view === 'results'
        ? t('tournaments.empty.resultsTitle')
        : status
          ? t('tournaments.empty.filteredTitle')
          : t('tournaments.empty.browseTitle');

  return (
    <main
      ref={scrollRef}
      className="discovery arena tournament-list-page content-scrollable"
      id="tournaments-screen"
    >
      <div className="discovery-wrap tournament-list-wrap">
        <DiscoveryHeader title={t('tournaments.title', 'Tournaments')} onBack={onBack}>
          <button
            className="discovery-icon-button"
            onClick={() => void refresh()}
            disabled={loading}
            aria-label={t('tournaments.actions.refresh', 'Refresh')}
          >
            <svg
              width="21"
              height="21"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M20 7v5h-5M4 17v-5h5" />
              <path d="M5.2 8A7.5 7.5 0 0 1 18 5.5L20 8M4 16l2 2.5A7.5 7.5 0 0 0 18.8 16" />
            </svg>
          </button>
        </DiscoveryHeader>
        <h1 className="sr-only">{t('tournaments.title', 'Tournaments')}</h1>
        {action && (
          <section
            className="tournament-list-current"
            aria-label={t('tournament2026.yourNextStep', 'Your next step')}
          >
            <span className="tournament-list-current__icon" aria-hidden="true">
              <BoltIcon size={24} />
            </span>
            <div>
              <p>{t('tournament2026.yourNextStep', 'Your next step')}</p>
              <h2>{getTournamentCurrentActionLabel(action, t)}</h2>
              <span>{action.tournamentName || currentEvent?.name}</span>
              <p>{getTournamentCurrentActionDescription(action, t)}</p>
            </div>
            <button
              className="tournament-list-button"
              disabled={busy}
              onClick={() => void runCurrentAction(action)}
            >
              {joining
                ? t('tournaments.actions.joining', 'Joining...')
                : getTournamentCurrentActionButtonLabel(action, t)}
            </button>
          </section>
        )}
        <div
          className="tournament-list-tabs"
          role="tablist"
          aria-label={t('tournaments.title', 'Tournaments')}
        >
          {modes.map((mode, index) => (
            <button
              key={mode.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              role="tab"
              id={`${listId}-${mode.id}`}
              aria-controls={`${listId}-panel`}
              aria-selected={view === mode.id}
              tabIndex={view === mode.id ? 0 : -1}
              onClick={() => setLocation({ ...location, view: mode.id })}
              onKeyDown={(event) => {
                const target =
                  event.key === 'ArrowRight'
                    ? (index + 1) % modes.length
                    : event.key === 'ArrowLeft'
                      ? (index + modes.length - 1) % modes.length
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? modes.length - 1
                          : null;
                if (target == null) return;
                event.preventDefault();
                setLocation({ ...location, view: modes[target].id });
                tabRefs.current[target]?.focus();
              }}
            >
              {mode.label}
              {mode.id === 'now' && nowTournaments.length > 0 && <span>{nowTournaments.length}</span>}
            </button>
          ))}
        </div>
        <div
          className={'tournament-list-content reference-paper' + (hasLivePanel ? ' tournament-list-content--with-live' : '')}
        >
          <section
            className="tournament-list-main"
            id={`${listId}-panel`}
            role="tabpanel"
            aria-labelledby={`${listId}-${view}`}
            tabIndex={0}
          >
            <div className="tournament-list-heading">
              <h2 className={view === 'browse' ? 'sr-only' : undefined}>
                {view === 'now'
                  ? t('tournaments.myTournaments', 'My tournaments')
                  : view === 'results'
                    ? t('tournament2026.yourResults', 'Your results')
                    : t('tournamentLobby.discover', 'Discover')}
              </h2>
              {!loading && !listError && (
                <span>
                  {t('tournaments.listedCount', {
                    count: displayed.length,
                    defaultValue: '{{count}} listed',
                  })}
                </span>
              )}
              {view === 'browse' && (
                <label className="tournament-list-filter" htmlFor={`${listId}-status`}>
                  <span>{t('tournamentLobby.status', 'Status')}</span>
                  <span className="tournament-list-filter__control">
                    <select
                      id={`${listId}-status`}
                      value={status}
                      onChange={(event) =>
                        setLocation({ view, status: event.currentTarget.value as TournamentFilter })
                      }
                    >
                      {FILTERS.map((filter) => (
                        <option key={filter} value={filter}>{filterLabels[filter]}</option>
                      ))}
                    </select>
                    <ChevronRightIcon size={16} />
                  </span>
                </label>
              )}
            </div>
            {(listError || localError || (actionError && !withdrawConfirm)) && (
              <div className="tournament-list-notice tournament-list-notice--error" data-feedback="notice" role="alert">
                <p>
                  {localError ||
                    (actionError ? playerErrorText(t, actionError, 'update') : playerErrorText(t, listError, 'tournament'))}
                </p>
                {listError ? (
                  <button onClick={() => void refresh()}>{t('common.retry', 'Try again')}</button>
                ) : (
                  <button
                    onClick={() => {
                      setLocalError(null);
                      clearActionError();
                    }}
                  >
                    {t('tournaments.actions.dismiss', 'Dismiss')}
                  </button>
                )}
              </div>
            )}
            {notice && (
              <div className="tournament-list-notice" role="status">
                <CheckIcon size={19} />
                <p>{notice}</p>
                <button onClick={() => setNotice(null)}>{t('tournaments.actions.dismiss', 'Dismiss')}</button>
              </div>
            )}
            {loading && displayed.length === 0 ? (
              <div className="tournament-list-loading" role="status">
                <p>{t('loading.tournaments', 'Loading tournaments...')}</p>
                {[0, 1, 2].map((index) => (
                  <div key={index} className="tournament-list-skeleton" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                ))}
              </div>
            ) : displayed.length > 0 ? (
              <div className="tournament-list-rows">
                {displayed.map((event, index) => (
                  <div
                    key={event.id}
                    style={{ '--tournament-row-order': Math.min(index, 4) } as CSSProperties}
                  >
                    <TournamentRow
                      tournament={event}
                      userMmr={userMmr}
                      busy={busy}
                      pending={pending?.id === event.id ? pending.action : null}
                      onRegister={() => void register(event)}
                      onWithdraw={() => {
                        clearActionError();
                        setWithdrawConfirm(event);
                      }}
                      onView={() => openEvent(event.id)}
                      actionLabel={
                        action?.tournamentId === event.id
                          ? getTournamentCurrentActionButtonLabel(action, t)
                          : undefined
                      }
                      onAction={
                        action?.tournamentId === event.id ? () => void runCurrentAction(action) : undefined
                      }
                    />
                  </div>
                ))}
              </div>
            ) : (
              !listError && (
                <div className="tournament-list-empty" role="status">
                  <span aria-hidden="true">
                    <TrophyIcon size={34} />
                  </span>
                  <h3>{emptyTitle}</h3>
                  <button
                    className="tournament-list-button tournament-list-button--secondary"
                    onClick={() =>
                      view === 'browse'
                        ? status
                          ? setLocation({ view, status: '' })
                          : void refresh()
                        : setLocation({ ...location, view: 'browse' })
                    }
                  >
                    {view === 'browse'
                      ? status
                        ? t('tournaments.empty.showActive', 'Show active tournaments')
                        : t('tournaments.actions.refresh', 'Refresh')
                      : t('tournament2026.exploreEvents', 'Explore tournaments')}
                  </button>
                </div>
              )
            )}
            {view === 'browse' && hasMoreTournaments && !loading && (
              <div className="tournament-list-more">
                {tournamentPageError && <p data-feedback="notice" role="alert">{playerErrorText(t, tournamentPageError, 'tournament')}</p>}
                <button
                  className="tournament-list-button tournament-list-button--secondary"
                  disabled={isLoadingMoreTournaments}
                  onClick={() => void loadMoreTournaments()}
                >
                  {isLoadingMoreTournaments
                    ? t('loading.tournaments', 'Loading tournaments...')
                    : t('common.loadMore', 'Load more')}
                </button>
              </div>
            )}
            {view === 'results' && hasMoreMyResults && !loading && (
              <div className="tournament-list-more">
                <button
                  className="tournament-list-button tournament-list-button--secondary"
                  disabled={isLoadingMoreMyResults}
                  onClick={() => void loadMoreMyResults()}
                >
                  {isLoadingMoreMyResults
                    ? t('loading.tournaments', 'Loading tournaments...')
                    : t('common.loadMore', 'Load more')}
                </button>
              </div>
            )}
          </section>
          {hasLivePanel && (
            <aside
              className="tournament-list-live"
              aria-label={t('tournaments.livePanel.title', 'Live matches')}
            >
              <div className="tournament-list-live__heading">
                <h2>{t('tournaments.livePanel.title', 'Live matches')}</h2>
              </div>
              {spectatorError ? (
                <div className="tournament-list-live__empty" role="status">
                  <p>{t('tournament2026.liveFailed', 'Live matches couldn’t be updated.')}</p>
                  <button className="tournament-list-link" onClick={() => void refresh()}>
                    {t('common.retry', 'Try again')}
                  </button>
                </div>
              ) : null}
              {spectatorMatches.map((match) => (
                <article className="tournament-live-match" key={match.matchId}>
                  <button
                    className="tournament-live-match__event"
                    onClick={() => openEvent(match.tournamentId)}
                  >
                    {match.tournamentName}
                  </button>
                  <p>
                    {t('tournaments.livePanel.round', {
                      round: match.roundNumber,
                      defaultValue: 'Round {{round}}',
                    })}
                  </p>
                  <div className="tournament-live-match__players">
                    {[match.player1, match.player2].map((player, index) => (
                      <div key={player.id || index}>
                        <PlayerPortrait name={player.name || t('tournaments.playerTbd', 'TBD')} />
                        <span>{player.name || t('tournaments.playerTbd', 'TBD')}</span>
                      </div>
                    ))}
                  </div>
                  <div className="tournament-live-match__footer">
                    <span>
                      {t('tournaments.livePanel.watching', {
                        count: match.spectatorCount,
                        defaultValue: '{{count}} watching',
                      })}
                    </span>
                    {match.nakamaMatchId && (
                      <button
                        className="tournament-list-button tournament-list-button--watch"
                        disabled={busy}
                        onClick={() => void join(match.nakamaMatchId!, true, match.tournamentId)}
                      >
                        {joining === match.nakamaMatchId
                          ? t('tournaments.actions.joining', 'Joining...')
                          : t('tournaments.actions.watch', 'Watch')}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </aside>
          )}
        </div>
      </div>
      {withdrawConfirm && (
        <SocialDialog
          title={withdrawConfirm.waitlistPosition
            ? t('tournaments.waitlist.leaveTitle', 'Leave the waitlist?')
            : t('tournaments.withdrawConfirm.title', 'Withdraw from tournament?')}
          onClose={() => setWithdrawConfirm(null)}
          busy={!!pending}
          footer={
            <>
              <button
                className="duel-button duel-button--secondary"
                disabled={!!pending}
                onClick={() => setWithdrawConfirm(null)}
              >
                {withdrawConfirm.waitlistPosition
                  ? t('common.cancel', 'Cancel')
                  : t('tournaments.withdrawConfirm.cancel', 'Keep registration')}
              </button>
              <button className="duel-button" disabled={!!pending} onClick={() => void withdraw()}>
                {pending
                  ? t('tournaments.actions.withdrawing', 'Withdrawing...')
                  : withdrawConfirm.waitlistPosition
                    ? t('tournaments.actions.leaveWaitlist', 'Leave waitlist')
                    : t('tournaments.actions.withdraw', 'Withdraw')}
              </button>
            </>
          }
        >
          <p>
            {withdrawConfirm.waitlistPosition
              ? t('tournaments.waitlist.leaveMessage', { name: withdrawConfirm.name, defaultValue: 'You are about to leave the waitlist for {{name}}.' })
              : t('tournaments.withdrawConfirm.message', {
                  name: withdrawConfirm.name,
                  defaultValue: 'You are about to withdraw from “{{name}}”.',
                })}
          </p>
          {actionError && (
            <p className="tournament-list-dialog-error" data-feedback="notice" role="alert">
              {playerErrorText(t, actionError, 'withdraw')}
            </p>
          )}
        </SocialDialog>
      )}
    </main>
  );
}

export default TournamentsScreen;
