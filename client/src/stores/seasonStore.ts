import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { SeasonHistoryPage, SeasonOutcome, SeasonOverview, SeasonRewardsResponse, SeasonRules, SeasonStandingsPage } from '../shared/types/seasons';

export type SeasonBoardView = 'top' | 'nearby';
export interface SeasonBoard {
  page: SeasonStandingsPage | null; loading: boolean; error: boolean; refreshRequired: boolean;
}
interface SeasonStore {
  ownerId: string | null; generation: number; routeGeneration: number; selectedSeasonId: string | null;
  overview: SeasonOverview | null; currentOverview: SeasonOverview | null; loading: boolean; error: boolean;
  updatedAt: number | null; serverOffsetMs: number; boardView: SeasonBoardView;
  boards: Record<SeasonBoardView, SeasonBoard>; rules: SeasonRules | null; rulesLoading: boolean; rulesError: boolean;
  rewards: SeasonRewardsResponse | null; rewardsLoading: boolean; rewardsError: boolean;
  outcome: SeasonOutcome | null; outcomeLoading: boolean; outcomeError: boolean;
  history: SeasonOutcome[]; historyCursor: string | null; historyLoaded: boolean; historyLoading: boolean; historyError: boolean;
  setOwner: (id: string | null) => void; openSeason: (id?: string | null) => void;
  fetchOverview: () => Promise<void>; fetchCurrentSummary: () => Promise<void>;
  setBoardView: (view: SeasonBoardView) => void; fetchBoard: (append?: boolean, background?: boolean) => Promise<void>;
  fetchRules: () => Promise<void>; fetchRewards: () => Promise<void>; fetchOutcome: () => Promise<void>;
  fetchHistory: (append?: boolean, background?: boolean) => Promise<void>; acknowledge: (receiptId: string) => Promise<void>; reset: () => void;
}
// A rival can move the player without changing the player's own revision.
export function seasonOverviewPlace(overview: SeasonOverview | null, page: SeasonStandingsPage | null) {
  if (!overview || overview.placePending) return null;
  const own = overview.ownStanding;
  return page && page.snapshotId === overview.boardSnapshotId && page.ownStanding?.revision === own?.revision
    ? page.ownStanding?.place : own?.place;
}

const blankBoard = (): SeasonBoard => ({ page: null, loading: false, error: false, refreshRequired: false });
const routeEmpty = () => ({ overview: null, loading: false, error: false, updatedAt: null, boards: { top: blankBoard(), nearby: blankBoard() }, rules: null, rulesLoading: false, rulesError: false, rewards: null, rewardsLoading: false, rewardsError: false, outcome: null, outcomeLoading: false, outcomeError: false });
const empty = () => ({ ...routeEmpty(), currentOverview: null, history: [], historyCursor: null, historyLoaded: false, historyLoading: false, historyError: false, serverOffsetMs: 0 });
export const useSeasonStore = create<SeasonStore>((set, get) => {
  const sequences: Record<string, number> = {};
  const next = (key: string) => (sequences[key] = (sequences[key] || 0) + 1);
  const capture = () => ({ owner: get().ownerId, generation: get().generation, route: get().routeGeneration, season: get().selectedSeasonId });
  const current = (request: ReturnType<typeof capture>, route = true) => !!request.owner && request.owner === get().ownerId && request.generation === get().generation && (!route || request.route === get().routeGeneration && request.season === get().selectedSeasonId);
  const seasonId = () => get().overview?.season?.id;
  return {
    ...empty(), ownerId: null, generation: 0, routeGeneration: 0, selectedSeasonId: null, boardView: 'top',
    setOwner: (ownerId) => { if (get().ownerId !== ownerId) set(state => ({ ...empty(), ownerId, selectedSeasonId: null, boardView: 'top', generation: state.generation + 1, routeGeneration: state.routeGeneration + 1 })); },
    reset: () => set(state => ({ ...empty(), ownerId: null, selectedSeasonId: null, boardView: 'top', generation: state.generation + 1, routeGeneration: state.routeGeneration + 1 })),
    openSeason: (id = null) => {
      if (get().selectedSeasonId === id) return;
      set(state => ({ ...routeEmpty(), selectedSeasonId: id, boardView: 'top', routeGeneration: state.routeGeneration + 1 }));
    },
    fetchOverview: async () => {
      if (!get().ownerId) return;
      const request = capture(), sequence = next('overview');
      const summarySequence = request.season ? null : next('summary');
      set({ loading: true, error: false });
      try {
        const response = await nakama.rpc<SeasonOverview>('get_season_overview_v2', request.season ? { seasonId: request.season } : {});
        if (!current(request) || sequences.overview !== sequence) return;
        if (response.schemaVersion !== 1 || !Number.isFinite(response.serverNowMs) || (request.season && response.season && response.season.id !== request.season)) throw new Error('SEASON_UNAVAILABLE');
        const previous = get().overview;
        const changed = previous?.season?.id !== response.season?.id || previous?.season?.outcomeRevision !== response.season?.outcomeRevision;
        const rulesChanged = previous?.rulesRevision !== response.rulesRevision || previous?.presentationRevision !== response.presentationRevision;
        // A rollover or correction invalidates both cached evidence and requests
        // already reading it, including failures that arrive after the new overview.
        if (changed) ['board:top', 'board:nearby', 'rewards', 'outcome', 'rules'].forEach(next);
        else if (rulesChanged) next('rules');
        set({ ...(changed ? routeEmpty() : {}), ...(rulesChanged ? { rulesLoading: false, rulesError: false } : {}), overview: response, rules: response.rules, loading: false, error: false, updatedAt: response.serverNowMs, serverOffsetMs: response.serverNowMs - Date.now(), ...(summarySequence !== null && sequences.summary === summarySequence ? { currentOverview: response } : {}) });
      } catch { if (current(request) && sequences.overview === sequence) set({ loading: false, error: true }); }
    },
    fetchCurrentSummary: async () => {
      if (!get().ownerId) return;
      const request = capture(), sequence = next('summary');
      try {
        const response = await nakama.rpc<SeasonOverview>('get_season_overview_v2', {});
        if (current(request, false) && sequences.summary === sequence && response.schemaVersion === 1) set({ currentOverview: response });
      } catch { /* Keep a loaded Home summary while reconnecting; the season screen exposes read errors. */ }
    },
    setBoardView: (view) => set({ boardView: view }),
    fetchBoard: async (append = false, background = false) => {
      const id = seasonId(), view = get().boardView, board = get().boards[view];
      if (background && (board.loading || board.refreshRequired)) return;
      if (!id || !get().ownerId || append && (board.loading || !board.page?.nextCursor || board.refreshRequired)) return;
      const request = capture(), sequence = next('board:' + view), cursor = append ? board.page?.nextCursor : undefined;
      const valid = () => current(request) && id === seasonId() && get().boardView === view && sequences['board:' + view] === sequence;
      set(state => ({ boards: { ...state.boards, [view]: { ...state.boards[view], loading: true, error: false } } }));
      try {
        const response = await nakama.rpc<SeasonStandingsPage>('list_season_standings_v2', { seasonId: id, view, limit: 30, ...(cursor ? { cursor } : {}) });
        if (!valid()) return;
        if (response.schemaVersion !== 1 || response.seasonId !== id || !Array.isArray(response.rows)) throw new Error('SEASON_UNAVAILABLE');
        // Poll the first page without discarding an expanded list or its cursor.
        const expanded = background && board.page && board.page.rows.length > response.rows.length;
        // An expired or replaced snapshot must never be appended to the reader's current list.
        if (response.refreshRequired || (append || expanded) && (board.page?.snapshotId !== response.snapshotId || board.page?.evidenceRevision !== response.evidenceRevision)) {
          set(state => ({ boards: { ...state.boards, [view]: { ...state.boards[view], loading: false, refreshRequired: true } } })); return;
        }
        if (expanded) return; // finally releases the loading state
        const rows = append && board.page ? [...board.page.rows, ...response.rows.filter(row => !board.page!.rows.some(old => old.userId === row.userId))] : response.rows;
        set(state => ({ boards: { ...state.boards, [view]: { page: { ...response, rows }, loading: false, error: false, refreshRequired: false } } }));
      } catch { if (valid()) set(state => ({ boards: { ...state.boards, [view]: { ...state.boards[view], loading: false, error: true } } })); }
      finally {
        // Tab changes invalidate the reply but still release that view's request indicator.
        if (current(request) && sequences['board:' + view] === sequence && get().boards[view].loading) set(state => ({ boards: { ...state.boards, [view]: { ...state.boards[view], loading: false } } }));
      }
    },
    fetchRules: async () => {
      const id = seasonId(); if (!id || !get().ownerId) return;
      const request = capture(), sequence = next('rules'); set({ rulesLoading: true, rulesError: false });
      try {
        const response = await nakama.rpc<{ schemaVersion: number; seasonId: string; rules: SeasonRules }>('get_season_rules_v2', { seasonId: id });
        if (!current(request) || id !== seasonId() || sequences.rules !== sequence) return;
        if (response.schemaVersion !== 1 || response.seasonId !== id || response.rules.schemaVersion !== 1) throw new Error('SEASON_UNAVAILABLE');
        set({ rules: response.rules, rulesLoading: false });
      } catch { if (current(request) && sequences.rules === sequence) set({ rulesLoading: false, rulesError: true }); }
    },
    fetchRewards: async () => {
      const id = seasonId(); if (!id || !get().ownerId) return;
      const request = capture(), sequence = next('rewards'); set({ rewardsLoading: true, rewardsError: false });
      try {
        const response = await nakama.rpc<SeasonRewardsResponse>('list_season_rewards_v2', { seasonId: id });
        if (!current(request) || id !== seasonId() || sequences.rewards !== sequence) return;
        if (response.schemaVersion !== 1 || response.seasonId !== id || !Array.isArray(response.rewards)) throw new Error('SEASON_UNAVAILABLE');
        set({ rewards: response, rewardsLoading: false });
      } catch { if (current(request) && sequences.rewards === sequence) set({ rewardsLoading: false, rewardsError: true }); }
    },
    fetchOutcome: async () => {
      const id = seasonId(); if (!id || !get().ownerId) return;
      const request = capture(), sequence = next('outcome'); set({ outcomeLoading: true, outcomeError: false });
      try {
        const response = await nakama.rpc<SeasonOutcome>('get_season_outcome_v2', { seasonId: id });
        if (!current(request) || id !== seasonId() || sequences.outcome !== sequence) return;
        if (response.seasonId !== id || !Number.isSafeInteger(response.revision)) throw new Error('SEASON_UNAVAILABLE');
        set({ outcome: response, outcomeLoading: false });
      } catch { if (current(request) && sequences.outcome === sequence) set({ outcomeLoading: false, outcomeError: true }); }
    },
    fetchHistory: async (append = false, background = false) => {
      if (!get().ownerId || (append || background) && get().historyLoading || append && !get().historyCursor) return;
      const request = capture(), sequence = next('history');
      const target = background ? get().history.length : 0;
      let cursor = append ? get().historyCursor : null;
      const results = new Map((append ? get().history : []).map(row => [row.seasonId, row]));
      const seen = new Set<string>();
      set({ historyLoading: true, historyError: false });
      try {
        // History uses a season-number cursor rather than a snapshot. Refresh
        // every loaded page atomically, keeping the old list on any failure.
        do {
          if (cursor) seen.add(cursor);
          const limit = Math.min(100, Math.max(20, target - results.size));
          const response: SeasonHistoryPage = await nakama.rpc<SeasonHistoryPage>('list_my_season_results_v2', { limit, ...(cursor ? { cursor } : {}) });
          if (!current(request, false) || sequences.history !== sequence) return;
          if (response.schemaVersion !== 1 || !Array.isArray(response.results) || response.nextCursor && seen.has(response.nextCursor)) throw new Error('SEASON_UNAVAILABLE');
          for (const row of response.results) if ((results.get(row.seasonId)?.revision ?? -1) <= row.revision) results.set(row.seasonId, row);
          cursor = response.nextCursor;
        } while (cursor && results.size < target);
        set({ history: [...results.values()], historyCursor: cursor, historyLoading: false, historyLoaded: true });
      } catch { if (current(request, false) && sequences.history === sequence) set({ historyLoading: false, historyError: true }); }
    },
    acknowledge: async (receiptId) => {
      if (!get().ownerId || !receiptId) return;
      const request = capture();
      try { await nakama.rpc('ack_season_receipt_v2', { receiptId }); if (current(request)) void get().fetchRewards(); }
      catch { /* Acknowledging a receipt never changes permanent ownership. */ }
    },
  };
});
