// Tournament Store
import { create } from 'zustand';
import nakama from '../shared/lib/nakama';

export type TournamentStatus =
  'upcoming' | 'registration' | 'in_progress' | 'paused' | 'completed' | 'cancelled';

export type TournamentParticipantStatus =
  'registered' | 'checked_in' | 'active' | 'eliminated' | 'winner' | 'forfeited' | 'disqualified';

export type TournamentMatchStatus = 'pending' | 'ready' | 'in_progress' | 'completed' | 'bye' | 'forfeit';

export interface TournamentBotDifficultyProfile {
  baseAccuracy: number;
  minAccuracy: number;
  maxAccuracy: number;
  roundAccuracyBonus: number;
  minDelayMs: number;
  maxDelayMs: number;
  roundDelayReductionMs: number;
  nearMissChance: number;
}

export interface TournamentBotPolicy {
  enabled: boolean;
  fillOnStart: boolean;
  replaceMissingBeforeMatch: boolean;
  botMmr: number;
  skipMmrBonusWhenBotInfluenced: boolean;
  difficulty: TournamentBotDifficultyProfile;
}

export interface Tournament {
  id: string;
  name: string;
  description?: string;
  format: string;
  bracketSize: number;
  category: string | null;
  minMmr: number;
  maxMmr: number;
  questionCount: number;
  registrationStart: string;
  registrationEnd: string;
  tournamentStart: string;
  status: TournamentStatus;
  currentRound: number;
  rewards: Record<string, unknown>;
  allowSpectators: boolean;
  registeredCount?: number;
  participantCount: number;
  seedingMode?: string;
  bestOfByRound?: Record<string, unknown>;
  grandFinalReset?: boolean;
  isRegistered?: boolean;
  participantStatus?: TournamentParticipantStatus;
  finalPlacement?: number | null;
  eligibilityMmr?: number;
  eligibilityMmrBasis?: 'global' | 'category' | string;
  isEligible?: boolean;
  questionPoolIds?: string[];
  botPolicy?: TournamentBotPolicy;
}

export interface TournamentParticipant {
  id: string;
  userId: string | null;
  displayName: string;
  seedNumber: number;
  mmrAtRegistration: number;
  status: TournamentParticipantStatus | string;
  isBot?: boolean;
  botProfileId?: string | null;
  botInfluenced?: boolean;
  finalPlacement: number | null;
  matchesPlayed: number;
  matchesWon: number;
  totalScore: number;
}

export interface TournamentMatch {
  id: string;
  roundNumber: number;
  matchNumber: number;
  bracketType: string;
  player1Id: string | null;
  player2Id: string | null;
  winnerId: string | null;
  player1UserId?: string | null;
  player2UserId?: string | null;
  winnerUserId?: string | null;
  player1IsBot?: boolean;
  player2IsBot?: boolean;
  winnerIsBot?: boolean;
  player1Score: number | null;
  player2Score: number | null;
  status: TournamentMatchStatus;
  scheduledTime: string | null;
  startedAt: string | null;
  completedAt: string | null;
  spectatorCount: number;
  nakamaMatchId?: string | null;
  bestOf?: number;
  seriesWinsPlayer1?: number;
  seriesWinsPlayer2?: number;
  seriesGameCount?: number;
}

export interface SpectatorMatch {
  matchId: string;
  nakamaMatchId: string | null;
  tournamentId: string;
  tournamentName: string;
  roundNumber: number;
  player1: { id: string | null; name: string };
  player2: { id: string | null; name: string };
  spectatorCount: number;
}

interface TournamentDetail {
  tournament: Tournament;
  participants: TournamentParticipant[];
  matches: TournamentMatch[];
  isRegistered: boolean;
  userParticipant: { id: string; status: string } | null;
}

// Ready check state for tournament matches
export interface ReadyCheckState {
  matchId: string;
  tournamentId: string;
  opponentName: string;
  userReady: boolean;
  opponentReady: boolean;
  nakamaMatchId?: string | null;
  startedAt: number;
  sessionId: number;
  availability: 'ready' | 'paused' | 'finished';
}

export interface CurrentTournamentAction {
  kind:
    | 'none'
    | 'ready_up'
    | 'play_match'
    | 'rejoin_match'
    | 'waiting_for_opponent'
    | 'waiting_next_round'
    | 'view_results'
    | 'registered'
    | 'waiting_start'
    | 'view';
  label: string;
  tournamentId?: string;
  tournamentName?: string;
  tournamentStatus?: TournamentStatus | string;
  participantStatus?: TournamentParticipantStatus | string | null;
  finalPlacement?: number | null;
  matchId?: string | null;
  nakamaMatchId?: string | null;
  opponentName?: string;
  roundNumber?: number | null;
  matchNumber?: number | null;
  bracketType?: string | null;
  totalRounds?: number | null;
  userReady?: boolean;
  opponentReady?: boolean;
}

interface TournamentState {
  tournaments: Tournament[];
  currentTournament: TournamentDetail | null;
  myTournaments: Tournament[];
  spectatorMatches: SpectatorMatch[];
  lastStatusFilter: string | null;
  isLoading: boolean;
  isRefreshing: boolean; // Separate state for background refresh (no spinner)
  isSpectatorLoading: boolean;
  isActionLoading: boolean; // Register/withdraw/start/ready check actions
  error: string | null;
  spectatorError: string | null;
  actionError: string | null;
  myTournamentsError: string | null;

  // Ready check state
  readyCheck: ReadyCheckState | null;
  isReadyConfirming: boolean;
  isReadyCancelling: boolean;
  currentTournamentAction: CurrentTournamentAction | null;

  // Actions
  fetchTournaments: (status?: string, options?: { background?: boolean }) => Promise<void>;
  fetchTournamentDetails: (tournamentId: string, isRefresh?: boolean) => Promise<void>;
  fetchMyTournaments: (options?: { background?: boolean }) => Promise<void>;
  fetchCurrentTournamentAction: (options?: {
    background?: boolean;
  }) => Promise<CurrentTournamentAction | null>;
  fetchSpectatorMatches: (options?: { background?: boolean }) => Promise<void>;
  registerForTournament: (tournamentId: string) => Promise<boolean>;
  withdrawFromTournament: (tournamentId: string) => Promise<boolean>;
  startTournamentMatch: (tournamentId: string, matchId: string) => Promise<string | null>;
  initiateReadyCheck: (
    tournamentId: string,
    matchId: string,
    opponentName: string,
    source?: 'user' | 'notification'
  ) => void;
  confirmReady: () => Promise<boolean>;
  cancelReadyCheck: (skipServer?: boolean) => Promise<boolean>;
  refreshReadyCheck: () => Promise<boolean>;
  handleOpponentReady: (nakamaMatchId?: string | null, expectedMatchId?: string) => void;
  handleOpponentCancelled: (expectedMatchId?: string) => void;
  clearActionError: () => void;
  reset: () => void;
}

const ACTIVE_MATCH_RECOVERY_ATTEMPTS = 18;
const ACTIVE_MATCH_RECOVERY_DELAY_MS = 500;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const hasMatchStartRaceError = (message: string): boolean => {
  const normalized = message.toLowerCase();
  return (
    normalized.includes('currently being started') ||
    normalized.includes('currently being initialized') ||
    normalized.includes('match is not ready to start') ||
    normalized.includes('match is not in ready state') ||
    normalized.includes('both players must be ready')
  );
};

const recoverActiveTournamentMatchId = async (
  expectedMatchId: string,
  attempts = ACTIVE_MATCH_RECOVERY_ATTEMPTS
): Promise<string | null> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const data = await nakama.rpc<{
        hasActiveMatch: boolean;
        initializing?: boolean;
        matchId?: string;
        nakamaMatchId?: string;
      }>('check_active_tournament_match', {});
      if (
        data.hasActiveMatch &&
        data.matchId === expectedMatchId &&
        data.nakamaMatchId &&
        !String(data.nakamaMatchId).startsWith('__starting__:')
      ) {
        return data.nakamaMatchId;
      }
    } catch {
      // Ignore transient polling errors; continue retry loop.
    }
    if (attempt < attempts - 1) {
      await sleep(ACTIVE_MATCH_RECOVERY_DELAY_MS);
    }
  }
  return null;
};

export const useTournamentStore = create<TournamentState>((set, get) => {
  let epoch = 0;
  let readyGeneration = 0;
  let readyQueue: Promise<unknown> = Promise.resolve();
  const dismissedReadyMatches = new Set<string>();
  const requests = { list: 0, detail: 0, mine: 0, action: 0, spectators: 0 };
  let loadingScreen: 'list' | 'detail' | null = null;

  // Ready and cancel RPCs must arrive in the same order as the user's actions.
  const enqueueReady = <T>(operation: () => Promise<T>): Promise<T> => {
    const queued = readyQueue.then(operation, operation);
    readyQueue = queued.catch(() => undefined);
    return queued;
  };

  const refreshMembership = (tournamentId: string) => {
    void get().fetchTournaments(get().lastStatusFilter || undefined, { background: true });
    void get().fetchMyTournaments({ background: true });
    void get().fetchCurrentTournamentAction({ background: true });
    if (get().currentTournament?.tournament.id === tournamentId) {
      void get().fetchTournamentDetails(tournamentId, true);
    }
  };

  return {
    tournaments: [],
    currentTournament: null,
    myTournaments: [],
    spectatorMatches: [],
    lastStatusFilter: null,
    isLoading: false,
    isRefreshing: false,
    isSpectatorLoading: false,
    isActionLoading: false,
    error: null,
    spectatorError: null,
    actionError: null,
    myTournamentsError: null,
    readyCheck: null,
    isReadyConfirming: false,
    isReadyCancelling: false,
    currentTournamentAction: null,

    fetchTournaments: async (status, options) => {
      const request = ++requests.list;
      const normalizedStatus = status || null;
      if (!options?.background) {
        loadingScreen = 'list';
        set({ isLoading: true, error: null });
      }
      set({ lastStatusFilter: normalizedStatus });
      try {
        const data = await nakama.rpc<{ tournaments: Tournament[] }>('get_tournaments', {
          status: normalizedStatus || undefined,
          limit: 50,
        });
        if (request !== requests.list) return;
        set({
          tournaments: data.tournaments || [],
          ...(loadingScreen === 'list' ? { isLoading: false, error: null } : {}),
        });
      } catch {
        if (request !== requests.list) return;
        if (loadingScreen === 'list') {
          set({ isLoading: false, error: 'Failed to load tournaments' });
        }
      }
    },

    fetchTournamentDetails: async (tournamentId, isRefresh = false) => {
      // An old mounted screen may finish its timer after a different detail was opened.
      if (isRefresh && get().currentTournament?.tournament.id !== tournamentId) return;
      const request = ++requests.detail;
      if (isRefresh) set({ isRefreshing: true });
      else {
        loadingScreen = 'detail';
        set((state) => ({
          isLoading: true,
          isRefreshing: false,
          error: null,
          currentTournament:
            state.currentTournament?.tournament.id === tournamentId ? state.currentTournament : null,
        }));
      }
      try {
        const data = await nakama.rpc<TournamentDetail>('get_tournament_details', { tournamentId });
        if (request !== requests.detail) return;
        set({
          currentTournament: data,
          isRefreshing: false,
          ...(loadingScreen === 'detail' ? { isLoading: false, error: null } : {}),
        });
      } catch {
        if (request !== requests.detail) return;
        set({
          isRefreshing: false,
          ...(loadingScreen === 'detail' ? { error: 'Failed to load tournament', isLoading: false } : {}),
        });
      }
    },

    fetchMyTournaments: async (options) => {
      const request = ++requests.mine;
      if (!options?.background) set({ myTournamentsError: null });
      try {
        const data = await nakama.rpc<{ tournaments: Tournament[] }>('get_my_tournaments', {});
        if (request === requests.mine)
          set({ myTournaments: data.tournaments || [], myTournamentsError: null });
      } catch (error) {
        if (request === requests.mine)
          set({
            myTournamentsError: error instanceof Error ? error.message : 'Failed to load your tournaments',
          });
      }
    },

    fetchCurrentTournamentAction: async (options) => {
      const request = ++requests.action;
      try {
        const data = await nakama.rpc<{ action?: CurrentTournamentAction }>(
          'get_current_tournament_action',
          {}
        );
        if (request !== requests.action) return get().currentTournamentAction;
        const action = data.action || null;
        set({ currentTournamentAction: action });
        return action;
      } catch (error) {
        if (!options?.background) console.error('Error fetching current tournament action:', error);
        // A transient failure must not erase the user's live next step.
        return null;
      }
    },

    fetchSpectatorMatches: async (options) => {
      const request = ++requests.spectators;
      if (!options?.background) set({ isSpectatorLoading: true, spectatorError: null });
      try {
        const data = await nakama.rpc<{ matches: SpectatorMatch[] }>('get_spectator_matches', {});
        if (request === requests.spectators)
          set({ spectatorMatches: data.matches || [], isSpectatorLoading: false, spectatorError: null });
      } catch (error) {
        if (request === requests.spectators)
          set({
            isSpectatorLoading: false,
            spectatorError: error instanceof Error ? error.message : 'Failed to load live matches',
          });
      }
    },

    registerForTournament: async (tournamentId) => {
      if (get().isActionLoading) return false;
      const operationEpoch = epoch;
      set({ isActionLoading: true, actionError: null });
      try {
        await nakama.rpc('register_for_tournament', { tournamentId });
        if (operationEpoch !== epoch) return false;
        set((state) => {
          const markRegistered = (tournament: Tournament): Tournament => {
            if (tournament.id !== tournamentId || tournament.isRegistered) return tournament;
            return {
              ...tournament,
              isRegistered: true,
              participantStatus: 'registered',
              participantCount: tournament.participantCount + 1,
              registeredCount: (tournament.registeredCount ?? tournament.participantCount) + 1,
            };
          };
          const source =
            state.tournaments.find((item) => item.id === tournamentId) ||
            (state.currentTournament?.tournament.id === tournamentId
              ? state.currentTournament.tournament
              : null);
          return {
            isActionLoading: false,
            tournaments: state.tournaments.map(markRegistered),
            myTournaments: state.myTournaments.some((item) => item.id === tournamentId)
              ? state.myTournaments.map(markRegistered)
              : source
                ? [markRegistered(source), ...state.myTournaments]
                : state.myTournaments,
            currentTournament:
              state.currentTournament?.tournament.id === tournamentId
                ? {
                    ...state.currentTournament,
                    isRegistered: true,
                    tournament: markRegistered(state.currentTournament.tournament),
                  }
                : state.currentTournament,
          };
        });
        refreshMembership(tournamentId);
        return true;
      } catch (error) {
        if (operationEpoch === epoch)
          set({
            actionError: error instanceof Error ? error.message : 'Failed to register',
            isActionLoading: false,
          });
        return false;
      }
    },

    withdrawFromTournament: async (tournamentId) => {
      if (get().isActionLoading) return false;
      const operationEpoch = epoch;
      set({ isActionLoading: true, actionError: null });
      try {
        await nakama.rpc('withdraw_from_tournament', { tournamentId });
        if (operationEpoch !== epoch) return false;
        set((state) => {
          const markWithdrawn = (tournament: Tournament): Tournament => {
            if (tournament.id !== tournamentId || !tournament.isRegistered) return tournament;
            return {
              ...tournament,
              isRegistered: false,
              participantStatus: undefined,
              participantCount: Math.max(0, tournament.participantCount - 1),
              registeredCount: Math.max(0, (tournament.registeredCount ?? tournament.participantCount) - 1),
            };
          };
          return {
            isActionLoading: false,
            tournaments: state.tournaments.map(markWithdrawn),
            myTournaments: state.myTournaments.filter((item) => item.id !== tournamentId),
            currentTournament:
              state.currentTournament?.tournament.id === tournamentId
                ? {
                    ...state.currentTournament,
                    isRegistered: false,
                    userParticipant: null,
                    tournament: markWithdrawn(state.currentTournament.tournament),
                  }
                : state.currentTournament,
          };
        });
        refreshMembership(tournamentId);
        return true;
      } catch (error) {
        if (operationEpoch === epoch)
          set({
            actionError: error instanceof Error ? error.message : 'Failed to withdraw',
            isActionLoading: false,
          });
        return false;
      }
    },

    startTournamentMatch: async (tournamentId: string, matchId: string) => {
      if (get().isActionLoading) return null;
      const operationEpoch = epoch;
      try {
        set({ isActionLoading: true, actionError: null });
        const data = await nakama.rpc<{
          matchId: string;
          startedAt?: string | null;
          alreadyInProgress?: boolean;
        }>('start_tournament_match', {
          tournamentId,
          matchId,
        });

        if (operationEpoch !== epoch) return null;
        // Update match status in local state
        set((state) => {
          if (state.currentTournament?.tournament.id === tournamentId) {
            const updatedMatches = state.currentTournament.matches.map((m) =>
              m.id === matchId
                ? {
                    ...m,
                    status: 'in_progress' as TournamentMatchStatus,
                    startedAt: data.startedAt ?? m.startedAt ?? null,
                    nakamaMatchId: data.matchId || null,
                  }
                : m
            );
            return {
              currentTournament: {
                ...state.currentTournament,
                matches: updatedMatches,
              },
              isActionLoading: false,
            };
          }
          return { isActionLoading: false };
        });

        return data.matchId || null;
      } catch (error) {
        if (operationEpoch !== epoch) return null;
        const message = error instanceof Error ? error.message : 'Failed to start match';
        console.error('Error starting tournament match:', error);

        if (hasMatchStartRaceError(message)) {
          const recoveredMatchId = await recoverActiveTournamentMatchId(matchId);
          if (operationEpoch !== epoch) return null;
          if (recoveredMatchId) {
            set((state) => {
              if (state.currentTournament?.tournament.id === tournamentId) {
                const updatedMatches = state.currentTournament.matches.map((m) =>
                  m.id === matchId
                    ? {
                        ...m,
                        status: 'in_progress' as TournamentMatchStatus,
                        nakamaMatchId: recoveredMatchId,
                        startedAt: m.startedAt ?? new Date().toISOString(),
                      }
                    : m
                );
                return {
                  currentTournament: {
                    ...state.currentTournament,
                    matches: updatedMatches,
                  },
                  isActionLoading: false,
                  actionError: null,
                };
              }
              return { isActionLoading: false, actionError: null };
            });
            return recoveredMatchId;
          }
        }

        set({ actionError: message, isActionLoading: false });
        return null;
      }
    },

    // The server owns readiness, match creation and no-show deadlines.
    initiateReadyCheck: (tournamentId, matchId, opponentName, source = 'user') => {
      const existing = get().readyCheck;
      const key = `${tournamentId}:${matchId}`;
      if (
        source === 'notification' &&
        (dismissedReadyMatches.has(key) || (existing && existing.matchId !== matchId))
      )
        return;
      if (existing?.matchId === matchId && existing.tournamentId === tournamentId) return;
      dismissedReadyMatches.delete(key);
      const action = get().currentTournamentAction;
      const matchingAction =
        action?.matchId === matchId && action.tournamentId === tournamentId ? action : null;
      set({
        actionError: null,
        isReadyConfirming: false,
        isReadyCancelling: false,
        readyCheck: {
          matchId,
          tournamentId,
          opponentName,
          sessionId: ++readyGeneration,
          userReady: matchingAction?.userReady === true,
          opponentReady: matchingAction?.opponentReady === true,
          nakamaMatchId: matchingAction?.nakamaMatchId || null,
          startedAt: Date.now(),
          availability:
            matchingAction?.kind === 'view_results'
              ? 'finished'
              : matchingAction?.tournamentStatus === 'paused'
                ? 'paused'
                : 'ready',
        },
      });
    },

    confirmReady: async () => {
      const snapshot = get().readyCheck;
      if (
        !snapshot ||
        get().isReadyConfirming ||
        get().isReadyCancelling ||
        snapshot.availability !== 'ready'
      )
        return false;
      const generation = readyGeneration;
      const operationEpoch = epoch;
      const isCurrent = () =>
        operationEpoch === epoch &&
        generation === readyGeneration &&
        get().readyCheck?.sessionId === snapshot.sessionId;
      set({ actionError: null, isReadyConfirming: true });
      return enqueueReady(async () => {
        if (!isCurrent()) return false;
        try {
          const result = await nakama.rpc<{ bothReady?: boolean; nakamaMatchId?: string | null }>(
            'tournament_ready_check',
            {
              tournamentId: snapshot.tournamentId,
              matchId: snapshot.matchId,
              ready: true,
            }
          );
          if (!isCurrent()) return false;
          set((state) => ({
            isReadyConfirming: false,
            readyCheck: state.readyCheck && {
              ...state.readyCheck,
              userReady: true,
              opponentReady: result.bothReady === true || state.readyCheck.opponentReady,
              nakamaMatchId: result.nakamaMatchId || state.readyCheck.nakamaMatchId || null,
            },
          }));
          return true;
        } catch (error) {
          if (!isCurrent()) return false;
          const message = error instanceof Error ? error.message : 'Failed to confirm ready';
          if (hasMatchStartRaceError(message)) {
            const recovered = await recoverActiveTournamentMatchId(snapshot.matchId, 10);
            if (!isCurrent()) return false;
            if (recovered) {
              set((state) => ({
                isReadyConfirming: false,
                actionError: null,
                readyCheck: state.readyCheck && {
                  ...state.readyCheck,
                  userReady: true,
                  opponentReady: true,
                  nakamaMatchId: recovered,
                },
              }));
              return true;
            }
          }
          set({ isReadyConfirming: false, actionError: message });
          return false;
        }
      });
    },

    cancelReadyCheck: async (skipServer = false) => {
      const snapshot = get().readyCheck;
      if (!snapshot || get().isReadyCancelling) return false;
      dismissedReadyMatches.add(`${snapshot.tournamentId}:${snapshot.matchId}`);
      const generation = ++readyGeneration;
      const operationEpoch = epoch;
      const isCurrent = () =>
        operationEpoch === epoch &&
        generation === readyGeneration &&
        get().readyCheck?.sessionId === snapshot.sessionId;
      if (skipServer) {
        set({ readyCheck: null, isReadyConfirming: false, isReadyCancelling: false, actionError: null });
        return true;
      }
      set({ isReadyCancelling: true, actionError: null });
      return enqueueReady(async () => {
        if (operationEpoch !== epoch) return false;
        try {
          const result = await nakama.rpc<{ nakamaMatchId?: string | null }>('tournament_ready_check', {
            tournamentId: snapshot.tournamentId,
            matchId: snapshot.matchId,
            ready: false,
          });
          if (!isCurrent()) return false;
          // If the opponent started the match first, the server can return the live match.
          if (result?.nakamaMatchId) {
            set((state) => ({
              isReadyConfirming: false,
              isReadyCancelling: false,
              readyCheck: state.readyCheck && {
                ...state.readyCheck,
                userReady: true,
                opponentReady: true,
                nakamaMatchId: result.nakamaMatchId,
              },
            }));
            return false;
          }
          set({ readyCheck: null, isReadyConfirming: false, isReadyCancelling: false, actionError: null });
          void get().fetchCurrentTournamentAction({ background: true });
          return true;
        } catch (error) {
          if (isCurrent())
            set({
              isReadyConfirming: false,
              isReadyCancelling: false,
              actionError: error instanceof Error ? error.message : 'Failed to cancel ready check',
            });
          return false;
        }
      });
    },

    refreshReadyCheck: async () => {
      const snapshot = get().readyCheck;
      if (!snapshot || get().isReadyConfirming || get().isReadyCancelling) return true;
      const operationEpoch = epoch;
      try {
        const { action } = await nakama.rpc<{ action?: CurrentTournamentAction }>(
          'get_current_tournament_action',
          {}
        );
        if (
          operationEpoch !== epoch ||
          get().readyCheck !== snapshot ||
          get().isReadyConfirming ||
          get().isReadyCancelling
        )
          return true;
        if (action?.matchId === snapshot.matchId && action.tournamentId === snapshot.tournamentId) {
          const finished = action.kind === 'view_results';
          set({
            readyCheck: {
              ...snapshot,
              userReady: action.userReady === true,
              opponentReady: action.opponentReady === true,
              nakamaMatchId:
                !finished && action.kind === 'rejoin_match' ? action.nakamaMatchId || null : null,
              availability: finished ? 'finished' : action.tournamentStatus === 'paused' ? 'paused' : 'ready',
            },
          });
        } else {
          // The global next action may refer to another event. Validate this match itself.
          const detail = await nakama.rpc<TournamentDetail>('get_tournament_details', {
            tournamentId: snapshot.tournamentId,
          });
          if (
            operationEpoch !== epoch ||
            get().readyCheck !== snapshot ||
            get().isReadyConfirming ||
            get().isReadyCancelling
          )
            return true;
          const match = detail.matches.find((item) => item.id === snapshot.matchId);
          const finished =
            !match ||
            !['ready', 'in_progress'].includes(match.status) ||
            ['completed', 'cancelled'].includes(detail.tournament.status) ||
            ['eliminated', 'forfeited', 'disqualified'].includes(detail.userParticipant?.status || '');
          set({
            readyCheck: {
              ...snapshot,
              nakamaMatchId:
                !finished &&
                match?.status === 'in_progress' &&
                match.nakamaMatchId &&
                !match.nakamaMatchId.startsWith('__starting__:')
                  ? match.nakamaMatchId
                  : null,
              availability: finished
                ? 'finished'
                : detail.tournament.status === 'paused'
                  ? 'paused'
                  : 'ready',
            },
          });
        }
        return true;
      } catch {
        return false;
      }
    },

    handleOpponentReady: (nakamaMatchId, expectedMatchId) => {
      const readyCheck = get().readyCheck;
      if (
        !readyCheck ||
        (expectedMatchId && readyCheck.matchId !== expectedMatchId) ||
        get().isReadyCancelling
      )
        return;
      set({
        readyCheck: {
          ...readyCheck,
          opponentReady: true,
          userReady: Boolean(nakamaMatchId) || readyCheck.userReady,
          nakamaMatchId: nakamaMatchId || readyCheck.nakamaMatchId || null,
        },
      });
    },

    handleOpponentCancelled: (expectedMatchId) => {
      const readyCheck = get().readyCheck;
      // A late cancellation must not clear a runtime match which has already started.
      if (
        !readyCheck ||
        (expectedMatchId && readyCheck.matchId !== expectedMatchId) ||
        readyCheck.nakamaMatchId
      )
        return;
      set({ readyCheck: { ...readyCheck, opponentReady: false } });
    },

    clearActionError: () => {
      set({ actionError: null });
    },

    reset: () => {
      epoch += 1;
      readyGeneration += 1;
      for (const key of Object.keys(requests) as Array<keyof typeof requests>) requests[key] += 1;
      loadingScreen = null;
      dismissedReadyMatches.clear();
      readyQueue = Promise.resolve();
      set({
        tournaments: [],
        currentTournament: null,
        myTournaments: [],
        spectatorMatches: [],
        lastStatusFilter: null,
        isLoading: false,
        isRefreshing: false,
        isSpectatorLoading: false,
        isActionLoading: false,
        error: null,
        spectatorError: null,
        actionError: null,
        myTournamentsError: null,
        readyCheck: null,
        isReadyConfirming: false,
        isReadyCancelling: false,
        currentTournamentAction: null,
      });
    },
  };
});
