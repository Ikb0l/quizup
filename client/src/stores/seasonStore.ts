import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
export interface Season {
  id: string;
  seasonNumber: number;
  name: string;
  startDate: string;
  endDate: string;
  rewardConfig: Record<string, unknown>;
}
export interface SeasonRanking {
  rank?: number;
  mmr: number;
  peakMmr: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
}
export interface LeaderboardEntry extends SeasonRanking {
  rank: number;
  userId: string;
  displayName: string;
  avatarUrl?: string;
}
interface SeasonState {
  available: boolean;
  currentSeason: Season | null;
  userRanking: SeasonRanking | null;
  leaderboard: LeaderboardEntry[];
  topPlayers: LeaderboardEntry[];
  isLoading: boolean;
  loadingMore: boolean;
  error: boolean;
  leaderboardError: boolean;
  total: number;
  nextOffset: number;
  requestId: number;
  fetchCurrentSeason: () => Promise<void>;
  fetchLeaderboard: (append?: boolean) => Promise<void>;
  reset: () => void;
}
export const useSeasonStore = create<SeasonState>((set, get) => ({
  available: false,
  currentSeason: null,
  userRanking: null,
  leaderboard: [],
  topPlayers: [],
  isLoading: false,
  loadingMore: false,
  error: false,
  leaderboardError: false,
  total: 0,
  nextOffset: 0,
  requestId: 0,
  fetchCurrentSeason: async () => {
    const requestId = get().requestId + 1;
    set({
      requestId,
      isLoading: true,
      loadingMore: false,
      error: false,
      leaderboardError: false,
      currentSeason: null,
      userRanking: null,
      leaderboard: [],
      topPlayers: [],
      total: 0,
      nextOffset: 0,
    });
    try {
      const data = await nakama.rpc<{
        available?: boolean;
        season: Season | null;
        userRanking: SeasonRanking | null;
        topPlayers: LeaderboardEntry[];
      }>('get_current_season', {});
      if (get().requestId !== requestId) return;
      set({
        available: data.available !== false,
        currentSeason: data.season,
        userRanking: data.userRanking,
        topPlayers: data.topPlayers || [],
        isLoading: false,
      });
      if (data.season) await get().fetchLeaderboard();
    } catch {
      if (get().requestId === requestId) set({ error: true, isLoading: false });
    }
  },
  fetchLeaderboard: async (append = false) => {
    const { currentSeason, loadingMore, nextOffset, requestId } = get();
    if (!currentSeason || loadingMore) return;
    set({ loadingMore: true, leaderboardError: false });
    try {
      const data = await nakama.rpc<{ leaderboard: LeaderboardEntry[]; total: number; offset: number }>(
        'get_season_leaderboard',
        { seasonId: currentSeason.id, limit: 30, offset: append ? nextOffset : 0 }
      );
      if (get().requestId !== requestId) return;
      set((state) => ({
        leaderboard: append
          ? [
              ...state.leaderboard,
              ...data.leaderboard.filter(
                (entry) => !state.leaderboard.some((old) => old.userId === entry.userId)
              ),
            ]
          : data.leaderboard,
        total: data.total,
        nextOffset: data.offset + data.leaderboard.length,
        loadingMore: false,
      }));
    } catch {
      if (get().requestId === requestId) set({ leaderboardError: true, loadingMore: false });
    }
  },
  reset: () =>
    set((state) => ({
      requestId: state.requestId + 1,
      currentSeason: null,
      userRanking: null,
      leaderboard: [],
      topPlayers: [],
      isLoading: false,
      loadingMore: false,
      error: false,
      leaderboardError: false,
      total: 0,
      nextOffset: 0,
    })),
}));
