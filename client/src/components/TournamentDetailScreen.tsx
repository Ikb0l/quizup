import { playerErrorText } from '../lib/player-feedback';
import { TournamentInvitationPanel } from './tournament/TournamentInvitationPanel';
import { TournamentOperationsPanel } from './tournament/TournamentOperationsPanel';
import { TournamentQualificationSummary } from './tournament/TournamentQualificationSummary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useTournamentStore, type TournamentMatch } from '../stores/tournamentStore';
import { useAuthStore } from '../stores/authStore';
import { useGameStore } from '../stores/gameStore';
import { useCategoryStore } from '../stores/categoryStore';
import { nakama } from '../shared/lib/nakama';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useTournamentMoment } from '../hooks/useTournamentMoment';
import { DiscoveryHeader } from './discovery/DiscoveryUI';
import { PlayerPortrait, SocialDialog } from './social/SocialUI';
import {
  CalendarIcon,
  CheckIcon,
  SearchIcon,
  TrophyIcon,
  UsersIcon,
  XIcon,
} from './ui/Icons';
import {
  canRegisterForTournament,
  canJoinTournamentWaitlist,
  canWithdrawFromTournament,
  getTournamentFormatLabel,
  getTournamentFormatLabelKey,
  getTournamentStatusPresentation,
  getTournamentAdmissionHint,
  getTournamentInvitationNotice,
  isTournamentEligibleForMmr,
  isTournamentFull,
} from './tournament/viewModels';
import { getTournamentRewardEntries } from './tournament/rewards';
import { getTournamentJoinErrorMessage } from './tournament/joinErrors';
import { TournamentRounds } from './tournament/detail/TournamentRounds';
import { TournamentCup, TournamentMomentEffect } from './tournament/TournamentMotion';
import '../styles/tournament-detail.css';

type DetailTab = 'overview' | 'brackets' | 'participants';
const detailTabs: DetailTab[] = ['overview', 'brackets', 'participants'];
function readTab(): DetailTab {
  const value = new URLSearchParams(window.location.hash.split('?')[1] || '').get('tab');
  if (value === 'schedule') return 'overview'; // Keep existing schedule links working.
  return detailTabs.includes(value as DetailTab) ? (value as DetailTab) : 'overview';
}

export function TournamentDetailScreen({
  tournamentId,
  onBack,
  onOpenPlayer,
}: {
  tournamentId: string;
  onBack: () => void;
  onOpenPlayer?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const categories = useCategoryStore((state) => state.categories);
  const currentUserId = nakama.getSession()?.user_id || user?.userId || null;
  const state = useTournamentStore(useShallow(state => ({
    currentTournament: state.currentTournament, isLoading: state.isLoading, error: state.error,
    actionError: state.actionError, isActionLoading: state.isActionLoading,
    fetchTournamentDetails: state.fetchTournamentDetails, clearActionError: state.clearActionError,
    initiateReadyCheck: state.initiateReadyCheck, startTournamentMatch: state.startTournamentMatch,
    registerForTournament: state.registerForTournament, withdrawFromTournament: state.withdrawFromTournament,
  })));
  const { fetchTournamentDetails, clearActionError } = state;
  // A response from a previous event must never paint over this event's identity.
  const detail = state.currentTournament?.tournament.id === tournamentId ? state.currentTournament : null;
  const tournament = detail?.tournament;
  const participants = detail?.participants || [];
  const matches = detail?.matches || [];
  const [activeTab, setActiveTab] = useState<DetailTab>(readTab);
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [isStartingMatch, setIsStartingMatch] = useState(false);
  const [search, setSearch] = useState('');
  const [operationsRefresh, setOperationsRefresh] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);
  const joiningRef = useRef(false);
  const scrollRef = useScreenScroll(`tournament:${tournamentId}`, Boolean(tournament));
  const moment = useTournamentMoment(tournamentId);

  useEffect(() => {
    setActiveTab(readTab());
    setSearch('');
    setMatchError(null);
    setShowWithdrawConfirm(false);
    setIsStartingMatch(false);
    joiningRef.current = false;
    clearActionError();
    void fetchTournamentDetails(tournamentId);
    return () => {
      requestRef.current += 1;
    };
  }, [tournamentId, fetchTournamentDetails, clearActionError]);
  useEffect(() => {
    const sync = () => setActiveTab(readTab());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);
  const refresh = useCallback(() => {
    if (document.visibilityState === 'visible') void fetchTournamentDetails(tournamentId, true);
  }, [tournamentId, fetchTournamentDetails]);
  useEffect(() => {
    const active = ['registration', 'upcoming', 'in_progress', 'paused'].includes(tournament?.status || '');
    const timer = active
      ? window.setInterval(refresh, tournament?.status === 'in_progress' ? 10000 : 15000)
      : undefined;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh, tournament?.status]);

  const selectTab = (tab: DetailTab) => {
    setActiveTab(tab);
    const [path, query = ''] = window.location.hash.split('?');
    const params = new URLSearchParams(query);
    params.set('tab', tab);
    window.history.replaceState(window.history.state, '', `${path}?${params}`);
  };
  const date = (value: string) =>
    Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleString(i18n.language, {
          month: i18n.language.startsWith('uz') ? '2-digit' : 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '—';
  const participantMap = useMemo(() => new Map((detail?.participants || []).map(participant => [participant.id, participant])), [detail?.participants]);
  const prestart = tournament?.status === 'upcoming' || tournament?.status === 'registration';
  const myParticipant = prestart && !detail?.isRegistered ? undefined : participants.find(
    (participant) => participant.userId === currentUserId || participant.id === detail?.userParticipant?.id
  );
  const ownMatch = (match: TournamentMatch) =>
    Boolean(
      currentUserId &&
      ((match.player1UserId || participantMap.get(match.player1Id || '')?.userId) ===
        currentUserId ||
        (match.player2UserId || participantMap.get(match.player2Id || '')?.userId) === currentUserId)
    );
  const myMatch = matches.find(
    (match) =>
      ownMatch(match) && match.player1Id && match.player2Id && ['ready', 'in_progress', 'tiebreak_pending'].includes(match.status)
  );
  const opponentFor = (match: TournamentMatch) => {
    const player1 = participantMap.get(match.player1Id || '');
    const player2 = participantMap.get(match.player2Id || '');
    const isFirst = (match.player1UserId || player1?.userId) === currentUserId;
    return {
      participant: isFirst ? player2 : player1,
      bot: isFirst
        ? Boolean(player2?.isBot || match.player2IsBot)
        : Boolean(player1?.isBot || match.player1IsBot),
    };
  };
  const playMatch = async (match: TournamentMatch) => {
    if (joiningRef.current || !tournament) return;
    setMatchError(null);
    const opponent = opponentFor(match);
    if (match.status === 'ready' && !opponent.bot) {
      state.initiateReadyCheck(
        tournamentId,
        match.id,
        opponent.participant?.displayName || t('tournaments.opponent', 'Opponent')
      );
      return;
    }
    joiningRef.current = true;
    setIsStartingMatch(true);
    const request = requestRef.current;
    try {
      const id = await state.startTournamentMatch(tournamentId, match.id);
      if (request !== requestRef.current) return;
      if (!id) {
        if (useTournamentStore.getState().readyCheck?.matchId === match.id) return;
        setMatchError(
          t(
            'tournaments.errors.matchUnavailable',
            'This match is not available yet. Refresh the tournament and try again.'
          )
        );
        refresh();
        return;
      }
      await useGameStore.getState().joinDirectMatch(id, undefined, { tournamentId });
    } catch (error) {
      if (request !== requestRef.current) return;
      setMatchError(
        getTournamentJoinErrorMessage(error, t, 'play', {
          participantStatus: myParticipant?.status,
          finalPlacement: myParticipant?.finalPlacement,
          roundNumber: match.roundNumber,
          totalPlayers: tournament.bracketSize,
        })
      );
      refresh();
    } finally {
      if (request === requestRef.current) {
        joiningRef.current = false;
        setIsStartingMatch(false);
      }
    }
  };
  const watchMatch = async (id: string) => {
    if (joiningRef.current) return;
    joiningRef.current = true;
    setIsStartingMatch(true);
    setMatchError(null);
    const request = requestRef.current;
    try {
      await useGameStore.getState().joinDirectMatch(id, undefined, { spectator: true, tournamentId });
    } catch (error) {
      if (request === requestRef.current) {
        setMatchError(getTournamentJoinErrorMessage(error, t, 'watch'));
        refresh();
      }
    } finally {
      if (request === requestRef.current) {
        joiningRef.current = false;
        setIsStartingMatch(false);
      }
    }
  };
  const register = async () => {
    setMatchError(null);
    if (await state.registerForTournament(tournamentId)) refresh();
    else {
      const failure = useTournamentStore.getState().actionError;
      if (failure) setMatchError(playerErrorText(t, failure, 'enter'));
    }
  };
  const withdraw = async () => {
    if (await state.withdrawFromTournament(tournamentId)) {
      setShowWithdrawConfirm(false);
      refresh();
    }
  };
  const heading = (
    <DiscoveryHeader title={t('tournaments.sectionLabel', 'Tournament')} onBack={onBack}>
      <button
        className="discovery-icon-button"
        onClick={() => { void fetchTournamentDetails(tournamentId, Boolean(tournament)); setOperationsRefresh(value => value + 1); }}
        disabled={state.isLoading}
        aria-label={t('tournaments.actions.refresh', 'Refresh')}
      >
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M20 7v5h-5M4 17v-5h5" />
          <path d="M5.2 8A7.5 7.5 0 0 1 18 5.5L20 8M4 16l2 2.5A7.5 7.5 0 0 0 18.8 16" />
        </svg>
      </button>
    </DiscoveryHeader>
  );
  if (!tournament)
    return (
      <main className="discovery tdetail-page content-scrollable" ref={scrollRef}>
        <div className="discovery-wrap">
          {heading}
          <section className="tdetail-empty" role={state.error ? 'alert' : 'status'} aria-busy={state.isLoading}>
            <TrophyIcon size={42} />
            <h1>
              {state.isLoading || !state.error
                ? t('tournament2026.loadingEvent', 'Opening the tournament…')
                : playerErrorText(t, state.error, 'tournament')}
            </h1>
            {!state.isLoading && state.error && (
              <button className="tdetail-button" onClick={() => void fetchTournamentDetails(tournamentId)}>
                {t('common.retry', 'Retry')}
              </button>
            )}
          </section>
        </div>
      </main>
    );

  const isRegistered = Boolean(detail?.isRegistered);
  const waitlistPosition = detail?.waitlistPosition ?? tournament.waitlistPosition ?? null;
  const effectiveTournament = { ...tournament, isRegistered, waitlistPosition };
  const userMmr = user?.profile?.mmr ?? 1000;
  const eligible = isTournamentEligibleForMmr(tournament, userMmr);
  const canRegister = canRegisterForTournament(effectiveTournament, userMmr);
  const canWaitlist = canJoinTournamentWaitlist(effectiveTournament, userMmr);
  const canWithdraw = canWithdrawFromTournament(effectiveTournament);
  const live = tournament.status === 'in_progress';
  const completed = tournament.status === 'completed';
  const paused = tournament.status === 'paused';
  const cancelled = tournament.status === 'cancelled';
  const eliminated = Boolean(
    myParticipant && ['eliminated', 'forfeited', 'disqualified', 'winner'].includes(myParticipant.status)
  );
  const visibleTabs = detailTabs;
  const canPlay = Boolean(
    myMatch &&
    myMatch.status !== 'tiebreak_pending' &&
    myParticipant &&
    (live || paused) &&
    !cancelled &&
    !completed &&
    !eliminated &&
    (myMatch.status === 'in_progress' || !paused) &&
    (myMatch.status === 'in_progress' || !myMatch.admission || ['ready','legacy'].includes(myMatch.admission.state))
  );
  const champion = participants.find(
    (participant) => participant.finalPlacement === 1 || participant.status === 'winner'
  );
  const status = getTournamentStatusPresentation(tournament.status);
  const formatKey = getTournamentFormatLabelKey(tournament.format);
  const format = formatKey
    ? t(formatKey, getTournamentFormatLabel(tournament.format))
    : getTournamentFormatLabel(tournament.format);
  const categoryName =
    categories.find((category) => category.id === tournament.category)?.name;
  const filled = tournament.registeredCount ?? tournament.participantCount;
  const completedMatches = matches.filter((match) =>
    ['completed', 'bye', 'forfeit'].includes(match.status)
  ).length;
  const tabLabels: Record<DetailTab, string> = {
    overview: tournament.operationsEnabled && (live || paused) && myParticipant ? t('tournamentOps.title') : t('tournaments.detail.tabs.overview', 'Overview'),
    brackets: t('tournaments.detail.tabs.brackets', 'Brackets'),
    participants: t('tournament2026.players', 'Players'),
  };
  const participantStatus = (value: string) =>
    t(`tournaments.participantStatus.${value}`, value.replaceAll('_', ' '));
  const playLabel = isStartingMatch
    ? t('tournaments.actions.starting', 'Starting…')
    : myMatch?.status === 'in_progress'
      ? t('tournamentDetail.resumeMatch', 'Resume match')
      : myMatch && !opponentFor(myMatch).bot
        ? t('tournaments.actions.readyUp', 'Ready up')
        : t('tournaments.actions.playMatch', 'Play match');
  const myRoundLabel = myMatch
    ? myMatch.bracketType === 'grand_final'
      ? myMatch.matchNumber === 2
        ? t('tournament2026.grandFinalReset', 'Grand final · reset')
        : t('tournaments.bracket.grandFinal', 'Grand final')
      : (myMatch.bracketType === 'losers' ? t('tournaments.bracket.losers', 'Losers bracket') + ' · ' : '') +
        t('tournaments.bracket.round', { round: myMatch.roundNumber, defaultValue: 'Round {{round}}' })
    : '';
  const admissionHint = getTournamentAdmissionHint(tournament);
  const invitationNotice = getTournamentInvitationNotice(tournament);
  const invitationIsPrimary = (tournament.eligibilityMode === 'selected'
    || tournament.eligibilityMode === 'mixed' && ['invited', 'accepted'].includes(tournament.invitation?.status || ''))
    && ['registration', 'upcoming'].includes(tournament.status) && !isRegistered && !myParticipant && !waitlistPosition;
  const joinHint = admissionHint ? t(admissionHint) : tournament.registrationAvailable === false
    ? t('tournament2026.registrationClosed', 'Registration is not open. Follow the schedule below.')
    : !eligible
      ? t('tournament2026.ratingRequired', {
        min: tournament.minMmr,
        max: tournament.maxMmr,
        defaultValue: 'Open to players with {{min}}–{{max}} MMR.',
        })
    : isTournamentFull(tournament)
      ? t('tournament2026.eventFull', 'All places are taken. You can still follow the bracket.')
      : t('tournament2026.registrationClosed', 'Registration is not open. Follow the schedule below.');
  const filteredParticipants = [...participants]
    .sort((a, b) =>
      completed
        ? (a.finalPlacement ?? Infinity) - (b.finalPlacement ?? Infinity) || a.seedNumber - b.seedNumber
        : a.seedNumber - b.seedNumber
    )
    .filter((participant) =>
      participant.displayName
        .toLocaleLowerCase(i18n.language)
        .includes(search.toLocaleLowerCase(i18n.language))
    );
  const rewardEntries = getTournamentRewardEntries(tournament.rewards)
    .map((reward) => {
      const { placement } = reward;
      const ordinal = placement.match(/^(\d+)(?:st|nd|rd|th)?$/)?.[1];
      const top = placement.match(/^top(\d+)$/)?.[1];
      const label = ordinal
        ? `#${ordinal}`
        : top
          ? t('tournament2026.topPlacement', { count: Number(top), defaultValue: 'Top {{count}}' })
          : placement === 'participant'
            ? t('tournament2026.participationReward', 'Participation')
            : placement.replaceAll('_', ' ');
      return { ...reward, label };
    });

  const eventDetails = (
    <div className="tdetail-overview">
      <section className="tdetail-about">
        <details className="tdetail-rules">
        <summary>{t('tournamentInvitations.rulesDetails')}<span aria-hidden="true">⌄</span></summary>
        <div className="tdetail-rules__body">
        {!invitationIsPrimary && <TournamentInvitationPanel key={tournament.id} tournament={tournament} onChanged={async()=>{await fetchTournamentDetails(tournamentId,true);}}/>}
        <TournamentQualificationSummary tournament={tournament} />
        <h2 className="sr-only">{t('tournaments.detail.overviewTitle', 'Overview')}</h2>
        {tournament.description && <p>{tournament.description}</p>}
        <dl className="tdetail-facts">
          <div>
            <dt>{t('tournaments.meta.format', 'Format')}</dt>
            <dd>{format}</dd>
          </div>
          <div>
            <dt>{t('tournaments.meta.questions', 'Questions')}</dt>
            <dd>{tournament.questionCount}</dd>
          </div>
          <div>
            <dt>{t('tournament2026.ratingRange', 'Rating range')}</dt>
            <dd>
              {tournament.minMmr}–{tournament.maxMmr} MMR
            </dd>
          </div>
          <div>
            <dt>{t('tournament2026.spectators', 'Spectators')}</dt>
            <dd>
              {t(
                tournament.allowSpectators
                  ? 'tournaments.detail.allowed'
                  : 'tournaments.detail.notAllowed',
                tournament.allowSpectators ? 'Allowed' : 'Not allowed'
              )}
            </dd>
          </div>
        </dl>
        </div>
        </details>
        {matches.length === 0 && <div className="tdetail-capacity">
          <div>
            <span>{t('tournament2026.drawPlaces', 'Places in the draw')}</span>
            <strong>
              {filled}
              <small> / {tournament.bracketSize}</small>
            </strong>
          </div>
          <progress
            max={Math.max(1, tournament.bracketSize)}
            value={Math.min(filled, tournament.bracketSize)}
            aria-label={t('tournament2026.drawPlaces', 'Places in the draw')}
          />
        </div>}
        {matches.length > 0 && (
          <button className="tdetail-progress-link" onClick={() => selectTab('brackets')}>
            <TrophyIcon size={22} />
            <span>
              <strong>{t('tournament2026.bracketProgress', 'Follow the bracket')}</strong>
              <small>
                {t('tournament2026.matchesComplete', {
                  count: completedMatches,
                  total: matches.length,
                  defaultValue: '{{count}} of {{total}} matches complete',
                })}
              </small>
            </span>
          </button>
        )}
      </section>
      <section className="tdetail-schedule">
        <details className="tdetail-schedule-details">
        <summary>{t('tournamentDetail.schedule', 'Schedule')}<span aria-hidden="true">⌄</span></summary>
        <ol>
          {[
            [
              t('tournament2026.registrationOpens', 'Registration opens'),
              tournament.registrationStart,
            ],
            [
              t('tournament2026.registrationCloses', 'Registration closes'),
              tournament.registrationEnd,
            ],
            [t('tournament2026.tournamentBegins', 'Tournament begins'), tournament.tournamentStart],
          ].map(([label, value], index) => (
            <li key={label} data-passed={Date.parse(value) < Date.now() || undefined}>
              <span className="tdetail-schedule__step" aria-hidden="true">
                {index + 1}
              </span>
              <div>
                <strong>{label}</strong>
                <time dateTime={value}>{date(value)}</time>
              </div>
            </li>
          ))}
        </ol>
        </details>
        {myParticipant && (
          <div className="tdetail-personal">
            <span className="tdetail-eyebrow">
              {t('tournaments.detail.yourStanding', 'Your standing')}
            </span>
            <strong>
              {myParticipant.finalPlacement
                ? `#${myParticipant.finalPlacement}`
                : participantStatus(myParticipant.status)}
            </strong>
            {myParticipant.matchesPlayed > 0 && <p>
              {t('tournament2026.wins', { count: myParticipant.matchesWon })} · {t('tournament2026.gamesPlayed', { count: myParticipant.matchesPlayed })}
            </p>}
          </div>
        )}
        {rewardEntries.length > 0 && (
          <div className="tdetail-rewards">
            <h3>{t('tournament2026.rewards', 'Rewards')}</h3>
            {rewardEntries.map((reward) => (
              <p key={reward.placement}>
                <span>{reward.label}</span>
                <strong>
                  {[
                    reward.competitionPoints ? t('tournaments.qualification.points',{count:reward.competitionPoints,defaultValue:'{{count}} competition points'}) : null,
                    reward.mmrBonus > 0
                      ? t('tournaments.rewards.mmrBonus', { amount: reward.mmrBonus, defaultValue: '+{{amount}} MMR' })
                      : null,
                    reward.coins > 0
                      ? t('tournaments.rewards.coins', { count: reward.coins, defaultValue: '{{count}} coins' })
                      : null,
                    reward.badge
                      ? t('tournaments.rewards.badge', { badge: reward.badge, defaultValue: 'Badge: {{badge}}' })
                      : null,
                  ].filter(Boolean).join(' · ')}
                </strong>
              </p>
            ))}
          </div>
        )}
      </section>
    </div>
  );

  return (
    <main
      ref={scrollRef}
      className="discovery tdetail-page content-scrollable"
      data-tab={activeTab}
      id="tournament-detail-screen"
    >
      <div className="discovery-wrap">
        {heading}
        <section className="tdetail-summary" key={tournament.id}>
          <div className="tdetail-summary__topline">
            <span className="tdetail-status" data-tone={status.tone}>
              <i aria-hidden="true" />
              {t(status.labelKey, status.fallbackLabel)}
            </span>
            {categoryName && <span className="tdetail-summary__topic">{categoryName}</span>}
          </div>
          <h1>{tournament.name}</h1>
          {tournament.bankPolicy === 'ordinary' && <p>{t('tournaments.ordinaryQuestions')}</p>}
          <div className="tdetail-summary__meta">
            <span>{format}</span>
            <span>
              <UsersIcon size={17} />
              {t('tournament2026.playerPlaces', {
                count: filled,
                total: tournament.bracketSize,
                defaultValue: '{{count}} / {{total}} players',
              })}
            </span>
            {!tournament.operationsEnabled && <span>
              <CalendarIcon size={17} />
              <time dateTime={tournament.tournamentStart}>{date(tournament.tournamentStart)}</time>
            </span>}
          </div>
        </section>
        <div className="tdetail-content">
          {(state.error || (!showWithdrawConfirm && state.actionError) || matchError) && (
            <div className="tdetail-alert" data-feedback="notice" role="alert">
              <p>{matchError || (state.actionError ? playerErrorText(t, state.actionError, 'update') : playerErrorText(t, state.error, 'tournament'))}</p>
              <button
                onClick={() => {
                  setMatchError(null);
                  clearActionError();
                  void fetchTournamentDetails(tournamentId, true);
                }}
                aria-label={t('tournaments.actions.refresh', 'Refresh')}
              >
                {t('tournaments.actions.refresh', 'Refresh')}
              </button>
            </div>
          )}
          {(paused || cancelled) && (
            <p className="tdetail-notice" role="status">
              {paused
                ? t('tournaments.alerts.paused', 'Tournament is currently paused by admin.')
                : t('tournaments.alerts.cancelled', 'Tournament has been cancelled.')}
            </p>
          )}
          {invitationIsPrimary ? (
            <TournamentInvitationPanel key={tournament.id} tournament={tournament} onChanged={async()=>{await fetchTournamentDetails(tournamentId,true);}}/>
          ) : completed && champion ? (
            <section className="tdetail-champion">
              {moment?.kind === 'champion' && <TournamentMomentEffect key={moment.key} moment={moment} />}
              <span className="tdetail-champion__medal">
                <TournamentCup size={30} champion />
              </span>
              <div>
                <span className="tdetail-eyebrow">
                  {t('tournaments.celebration.championTitle', 'Tournament champion')}
                </span>
                <h2>{champion.displayName}</h2>
                {moment?.kind === 'champion' && <span className="tournament-moment-label" role="status">{t('tournamentMotion.champion')}</span>}
              </div>
              <button className="tdetail-text-button" onClick={() => selectTab('participants')}>
                {t('tournament2026.standings', 'Standings')}
              </button>
            </section>
          ) : (
            !cancelled && !(tournament.operationsEnabled && myParticipant && (live || paused) && !eliminated) && (
              <section
                className="tdetail-action"
                data-ready={canPlay || undefined}
                aria-label={t('tournaments.detail.yourStanding', 'Your standing')}
              >
                {moment && moment.kind !== 'champion' && <TournamentMomentEffect key={moment.key} moment={moment} />}
                <span className="tdetail-action__icon">
                  {isRegistered || waitlistPosition ? <CheckIcon size={24} /> : <TournamentCup size={25} />}
                </span>
                <div>
                  <h2>
                    {canPlay && myMatch
                      ? t('tournament2026.youVs', {
                          name:
                            opponentFor(myMatch).participant?.displayName ||
                            t('tournaments.opponent', 'Opponent'),
                          defaultValue: 'You vs {{name}}',
                        })
                      : myParticipant
                        ? participantStatus(myParticipant.status)
                        : waitlistPosition
                          ? t('tournaments.waitlist.position', { position: waitlistPosition, defaultValue: 'Waitlist position #{{position}}' })
                        : invitationNotice && !completed
                          ? t(invitationNotice.titleKey)
                        : canRegister || canWaitlist
                          ? t('tournament2026.registrationCloses', 'Registration closes')
                          : completed
                            ? t('tournaments.celebration.completedTitle', 'Tournament completed')
                            : t('tournaments.detail.tabs.brackets', 'Brackets')}
                  </h2>
                  <p>
                    {canPlay && myMatch
                      ? <>
                          {myRoundLabel}
                          {(myMatch.bestOf || 1) > 1 && <> · {t('tournaments.seriesLabel', {
                            bestOf: myMatch.bestOf,
                            wins1: myMatch.seriesWinsPlayer1 || 0,
                            wins2: myMatch.seriesWinsPlayer2 || 0,
                            defaultValue: 'Bo{{bestOf}} · {{wins1}}:{{wins2}}',
                          })}</>}
                        </>
                      : completed
                        ? t(
                            'tournaments.celebration.completedSubtitle',
                            'Final standings are available in participants.'
                          )
                        : eliminated
                          ? t('tournamentDetail.runComplete', 'Your run is complete.')
                          : isRegistered
                            ? paused
                              ? t('tournamentDetail.waitingResume', 'Waiting for resume')
                              : live
                                ? myMatch?.status === 'tiebreak_pending'
                                  ? t('tournamentDetail.waitingTiebreak', 'Your match is tied. The organizer must arrange a tiebreak before either player can advance.')
                                  : t('tournamentDetail.waitingPairing', 'Waiting for your next match')
                                : t('tournamentDetail.startsAt', {
                                    date: date(tournament.tournamentStart), defaultValue: 'Starts {{date}}',
                                  })
                            : waitlistPosition
                              ? t('tournaments.waitlist.promotionHint', 'You will be registered if a place opens.')
                            : canRegister || canWaitlist
                              ? <time dateTime={tournament.invitation?.status==='accepted'?tournament.qualificationRules?.checkInDeadline || tournament.registrationEnd:tournament.registrationEnd}>{date(tournament.invitation?.status==='accepted'?tournament.qualificationRules?.checkInDeadline || tournament.registrationEnd:tournament.registrationEnd)}</time>
                              : joinHint}
                  </p>
                  {moment && moment.kind !== 'champion' && <span className="tournament-moment-label" role="status">{t('tournamentMotion.' + moment.kind)}</span>}
                </div>
                {canPlay && myMatch ? (
                  <button
                    className="tdetail-button"
                    disabled={isStartingMatch}
                    onClick={() => void playMatch(myMatch)}
                  >
                    {playLabel}
                  </button>
                ) : canRegister || canWaitlist ? (
                  <button
                    className="tdetail-button"
                    disabled={state.isActionLoading}
                    onClick={() => void register()}
                  >
                    {state.isActionLoading
                      ? t('tournaments.actions.joining', 'Joining…')
                      : tournament.invitation?.status==='accepted'
                        ? t(canWaitlist?'tournamentInvitations.checkInWaitlist':'tournamentInvitations.checkIn')
                      : tournament.eligibilityMode==='top_n'
                        ? t('tournaments.qualification.checkIn','Confirm check-in')
                      : canWaitlist
                        ? t('tournaments.actions.joinWaitlist', 'Join waitlist')
                        : t('tournament2026.joinTournament', 'Join tournament')}
                  </button>
                ) : canWithdraw ? (
                  <button
                    className="tdetail-text-button"
                    disabled={state.isActionLoading}
                    onClick={() => setShowWithdrawConfirm(true)}
                  >
                    {waitlistPosition
                      ? t('tournaments.actions.leaveWaitlist', 'Leave waitlist')
                      : t('tournaments.actions.withdraw', 'Withdraw')}
                  </button>
                ) : null}
              </section>
            )
          )}

          <div
            className="tdetail-tabs"
            role="tablist"
            aria-label={t('tournament2026.eventSections', 'Tournament sections')}
          >
            {visibleTabs.map((tab, index) => (
              <button
                key={tab}
                id={`tournament-tab-${tab}`}
                role="tab"
                aria-selected={activeTab === tab}
                aria-controls={activeTab === tab ? `tournament-panel-${tab}` : undefined}
                tabIndex={activeTab === tab ? 0 : -1}
                onClick={() => selectTab(tab)}
                onKeyDown={(event) => {
                  const next =
                    event.key === 'ArrowRight'
                      ? (index + 1) % visibleTabs.length
                      : event.key === 'ArrowLeft'
                        ? (index + visibleTabs.length - 1) % visibleTabs.length
                        : event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? visibleTabs.length - 1
                            : null;
                  if (next !== null) {
                    event.preventDefault();
                    selectTab(visibleTabs[next]);
                    document.getElementById(`tournament-tab-${visibleTabs[next]}`)?.focus();
                  }
                }}
              >
                {tabLabels[tab]}
                {tab === 'participants' && <span>{participants.length}</span>}
              </button>
            ))}
          </div>
          <section
            className="tdetail-panel"
            id={`tournament-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`tournament-tab-${activeTab}`}
            tabIndex={0}
            key={activeTab}
          >
            {activeTab === 'overview' && (tournament.operationsEnabled ?
              <TournamentOperationsPanel
                key={tournamentId}
                tournamentId={tournamentId}
                participant={Boolean(myParticipant) || (prestart && isRegistered)}
                canCheckIn={!eliminated && (live || paused || (prestart && isRegistered))}
                active={(live || paused) && !eliminated}
                onChanged={refresh}
                refreshRequest={operationsRefresh}
                rules={eventDetails}
                playAction={canPlay && myMatch ? { matchId: myMatch.id, label: playLabel, busy: isStartingMatch, onPlay: () => void playMatch(myMatch) } : undefined}
              /> : eventDetails)}
            {activeTab === 'brackets' && (
              <TournamentRounds
                advanceId={moment?.kind === 'advance' ? moment.key.slice('advance:'.length) : undefined}
                key={tournamentId}
                matches={matches}
                participants={participants}
                currentUserId={currentUserId}
                isPaused={paused}
                isCancelled={cancelled}
                isCompleted={completed}
                canParticipate={Boolean(myParticipant && !eliminated && (live || paused))}
                allowSpectators={tournament.allowSpectators}
                busy={isStartingMatch}
                onPlay={(match) => void playMatch(match)}
                onWatch={(id) => void watchMatch(id)}
              />
            )}
            {activeTab === 'participants' && (
              <section>
                <div className="tdetail-section-heading">
                  <div>
                    <h2>
                      {completed
                        ? t('tournament2026.standings', 'Standings')
                        : t('tournament2026.players', 'Players')}
                    </h2>
                  </div>
                  <div className="tdetail-player-tools">
                    {myParticipant && participants.length > 4 && (
                      <button
                        className="tdetail-text-button"
                        onClick={() => {
                          setSearch(myParticipant.displayName);
                          searchRef.current?.focus();
                        }}
                      >
                        {t('tournamentDetail.findMe', 'Find me')}
                      </button>
                    )}
                    <span className="tdetail-total">{participants.length}</span>
                  </div>
                </div>
                {participants.length > 4 && (
                  <label className="tdetail-search">
                    <SearchIcon size={20} />
                    <input
                      ref={searchRef}
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={t('tournament2026.findPlayer', 'Find a player')}
                      aria-label={t('tournament2026.findPlayer', 'Find a player')}
                    />
                    {search && (
                      <button onClick={() => setSearch('')} aria-label={t('common.clear', 'Clear')}>
                        <XIcon size={18} />
                      </button>
                    )}
                  </label>
                )}
                {filteredParticipants.length ? (
                  <ol className="tdetail-players">
                    {filteredParticipants.map((participant) => {
                      const canOpen = Boolean(onOpenPlayer && participant.userId && !participant.isBot);
                      const Row = canOpen ? 'button' : 'div';
                      return (
                        <li key={participant.id}>
                          <Row
                            className="tdetail-player"
                            data-self={participant.userId === currentUserId || undefined}
                            onClick={canOpen ? () => onOpenPlayer!(participant.userId!) : undefined}
                          >
                            <span className="tdetail-player__place">
                              {completed
                                ? participant.finalPlacement
                                  ? `#${participant.finalPlacement}`
                                  : '—'
                                : participant.seedNumber
                                  ? `#${participant.seedNumber}`
                                  : '—'}
                            </span>
                            <PlayerPortrait name={participant.displayName} />
                            <span className="tdetail-player__identity">
                              <strong>{participant.displayName}</strong>
                              <small>
                                {participant.isBot
                                  ? t('tournaments.participantStatus.bot', 'BOT') + ' · '
                                  : participant.userId === currentUserId
                                    ? t('tournaments.bracket.you', 'You') + ' · '
                                    : ''}
                                {participant.mmrAtRegistration} MMR
                              </small>
                            </span>
                            <span
                              className="tdetail-player__status"
                              data-winner={participant.status === 'winner' || undefined}
                            >
                              {participantStatus(participant.status)}
                              {completed && (
                                <small>
                                  {t('tournament2026.wins', {
                                    count: participant.matchesWon,
                                    defaultValue: '{{count}} wins',
                                  })}
                                </small>
                              )}
                            </span>
                          </Row>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <div className="tdetail-empty">
                    <UsersIcon size={30} />
                    <h3>
                      {search
                        ? t('tournament2026.noPlayerFound', 'No matching players')
                        : t('tournaments.detail.noParticipants', 'No participants yet.')}
                    </h3>
                    <p>
                      {search
                        ? t('tournament2026.tryAnotherName', 'Try another name.')
                        : t('tournament2026.firstPlayerHint', 'Registered players will appear here.')}
                    </p>
                  </div>
                )}
              </section>
            )}
          </section>
        </div>
      </div>
      {showWithdrawConfirm && (
        <SocialDialog
          title={waitlistPosition
            ? t('tournaments.waitlist.leaveTitle', 'Leave the waitlist?')
            : t('tournaments.withdrawConfirm.title', 'Withdraw from tournament?')}
          busy={state.isActionLoading}
          onClose={() => setShowWithdrawConfirm(false)}
          footer={
            <>
              <button
                className="duel-button duel-button--secondary"
                disabled={state.isActionLoading}
                onClick={() => setShowWithdrawConfirm(false)}
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                className="duel-button"
                disabled={state.isActionLoading}
                onClick={() => void withdraw()}
              >
                {state.isActionLoading
                  ? t('tournaments.actions.withdrawing', 'Withdrawing…')
                  : waitlistPosition
                    ? t('tournaments.actions.leaveWaitlist', 'Leave waitlist')
                    : t('tournaments.withdrawConfirm.confirm', 'Yes, withdraw')}
              </button>
            </>
          }
        >
          <p>
            {waitlistPosition
              ? t('tournaments.waitlist.leaveMessage', { name: tournament.name, defaultValue: 'You are about to leave the waitlist for {{name}}.' })
              : t('tournaments.withdrawConfirm.message', {
                  name: tournament.name,
                  defaultValue: 'You are about to withdraw from "{{name}}".',
                })}
          </p>
          {state.actionError && (
            <p data-feedback="notice" role="alert" className="tdetail-dialog-error">
              {playerErrorText(t, state.actionError, 'withdraw')}
            </p>
          )}
        </SocialDialog>
      )}
    </main>
  );
}

export default TournamentDetailScreen;
