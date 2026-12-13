import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { ChampionshipOverview, ChampionshipResultsPage } from '../shared/types/championship';

type Response = 'accept' | 'decline';
interface ChampionshipStore {
  ownerId: string | null; seasonId: string | null; generation: number;
  overview: ChampionshipOverview | null; loading: boolean; error: boolean;
  results: ChampionshipResultsPage | null; resultsLoading: boolean; resultsError: boolean; resultsChanged: boolean;
  responding: Response | null; responseError: boolean; responseChanged: boolean;
  pendingOperation: { operationId: string; expectedRevision: number; response: Response } | null;
  bind: (ownerId: string | null, seasonId: string | null) => void;
  fetch: () => Promise<void>; fetchResults: (append?: boolean, background?: boolean) => Promise<void>;
  respond: (response: Response) => Promise<void>;
}
const empty = () => ({ overview: null, loading: false, error: false, results: null, resultsLoading: false, resultsError: false, resultsChanged: false, responding: null, responseError: false, responseChanged: false, pendingOperation: null });
export const useChampionshipStore = create<ChampionshipStore>((set, get) => {
  let readSequence = 0, resultSequence = 0;
  const capture = () => ({ ownerId: get().ownerId, seasonId: get().seasonId, generation: get().generation });
  const current = (request: ReturnType<typeof capture>) => !!request.ownerId && !!request.seasonId && request.ownerId === get().ownerId && request.seasonId === get().seasonId && request.generation === get().generation;
  const valid = (response: ChampionshipOverview, seasonId: string | null) => response.schemaVersion === 1 && response.seasonId === seasonId && Number.isFinite(response.serverNowMs);
  return {
    ...empty(), ownerId: null, seasonId: null, generation: 0,
    bind: (ownerId, seasonId) => { if (get().ownerId !== ownerId || get().seasonId !== seasonId) set(state => ({ ...empty(), ownerId, seasonId, generation: state.generation + 1 })); },
    fetch: async () => {
      const request = capture(); if (!request.ownerId || !request.seasonId) return;
      const sequence = ++readSequence; set({ loading: true, error: false });
      try {
        const response = await nakama.rpc<ChampionshipOverview>('get_season_championship_v1', { seasonId: request.seasonId });
        if (!current(request) || sequence !== readSequence) return;
        if (!valid(response, request.seasonId)) throw new Error('CHAMPIONSHIP_UNAVAILABLE');
        // A write can safely retry its exact operation even when its response was lost.
        set({ overview: response, loading: false, error: false });
      } catch { if (current(request) && sequence === readSequence) set({ loading: false, error: true }); }
    },
    fetchResults: async (append = false, background = false) => {
      const request = capture(), old = get().results;
      if (background && (get().resultsLoading || get().resultsChanged)) return;
      if (!request.ownerId || !request.seasonId || append && (get().resultsLoading || !old?.nextCursor || get().resultsChanged)) return;
      const sequence = ++resultSequence; set({ resultsLoading: true, resultsError: false });
      try {
        const response = await nakama.rpc<ChampionshipResultsPage>('list_season_championship_results_v1', { seasonId: request.seasonId, limit: 30, ...(append && old?.nextCursor ? { cursor: old.nextCursor } : {}) });
        if (!current(request) || sequence !== resultSequence) return;
        if (response.schemaVersion !== 1 || response.seasonId !== request.seasonId || !Array.isArray(response.results)) throw new Error('CHAMPIONSHIP_UNAVAILABLE');
        const expanded = background && old && old.results.length > response.results.length;
        if ((append || expanded) && old && (old.championshipId !== response.championshipId || old.revision !== response.revision)) { set({ resultsLoading: false, resultsChanged: true }); return; }
        if (expanded) { set({ resultsLoading: false }); return; }
        const results = append && old ? [...old.results, ...response.results.filter(row => !old.results.some(previous => previous.userId === row.userId))] : response.results;
        set({ results: { ...response, results }, resultsLoading: false, resultsError: false, resultsChanged: false });
      } catch (error) {
        if (current(request) && sequence === resultSequence) {
          const changed = append && String(error).includes('CHAMPIONSHIP_CURSOR_STALE');
          set({ resultsLoading: false, resultsError: !changed, resultsChanged: changed });
        }
      }
    },
    respond: async (response) => {
      const request = capture(), overview = get().overview;
      if (!request.ownerId || !request.seasonId || get().responding || !overview?.own) return;
      const pending = get().pendingOperation;
      if (pending && pending.response !== response || !pending && !overview.capabilities[response]) return;
      const operation = pending || { operationId: crypto.randomUUID(), expectedRevision: overview.own.revision, response };
      ++readSequence; set({ responding: response, responseError: false, responseChanged: false, pendingOperation: operation, loading: false });
      try {
        const result = await nakama.rpc<ChampionshipOverview>('respond_season_championship_v1', { seasonId: request.seasonId, ...operation });
        if (!current(request)) return;
        if (!valid(result, request.seasonId)) throw new Error('CHAMPIONSHIP_UNAVAILABLE');
        ++readSequence;
        set({ overview: result, responding: null, responseError: false, responseChanged: false, pendingOperation: null });
        // A deduplicated response describes the original operation. Re-read the current event.
        void get().fetch();
      } catch (error) {
        if (!current(request)) return;
        const message = error instanceof Error ? error.message : String(error);
        const definitive = /CHAMPIONSHIP_(REVISION_CONFLICT|OPERATION_CONFLICT|RESPONSE_NOT_ALLOWED|ALREADY_RESPONDED|NOT_CANDIDATE|ACCOUNT_INELIGIBLE|SOURCE_CHANGED|TERMINAL)/.test(message);
        set({ responding: null, responseError: !definitive, responseChanged: definitive, ...(definitive ? { pendingOperation: null } : {}) });
        if (definitive) void get().fetch();
      }
    },
  };
});

interface HonorsStore {
  ownerId: string | null; generation: number; page: import('../shared/types/championship').ChampionshipHonorsPage | null;
  loading: boolean; error: boolean; setOwner: (ownerId: string | null) => void; fetch: (append?: boolean) => Promise<void>;
}
export const useChampionshipHonorsStore = create<HonorsStore>((set, get) => {
  let sequence = 0;
  return {
    ownerId: null, generation: 0, page: null, loading: false, error: false,
    setOwner: ownerId => { if (ownerId !== get().ownerId) set(state => ({ ownerId, generation: state.generation + 1, page: null, loading: false, error: false })); },
    fetch: async (append = false) => {
      const { ownerId, generation, page } = get(); if (!ownerId || append && (get().loading || !page?.nextCursor)) return;
      const request = ++sequence; set({ loading: true, error: false });
      const valid = () => ownerId === get().ownerId && generation === get().generation && request === sequence;
      try {
        const response = await nakama.rpc<import('../shared/types/championship').ChampionshipHonorsPage>('list_own_championship_honors_v1', { limit: 12, ...(append && page?.nextCursor ? { cursor: page.nextCursor } : {}) });
        if (!valid()) return;
        if (response.schemaVersion !== 1 || !Array.isArray(response.honors)) throw new Error('CHAMPIONSHIP_UNAVAILABLE');
        const honors = append && page ? [...page.honors, ...response.honors.filter(row => !page.honors.some(previous => previous.championshipId === row.championshipId && previous.kind === row.kind))] : response.honors;
        set({ page: { ...response, honors }, loading: false, error: false });
      } catch { if (valid()) set({ loading: false, error: true }); }
    },
  };
});
