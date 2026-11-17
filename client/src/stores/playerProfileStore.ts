import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { DetailedProfile } from './profileStore';
import { useProgressionStore } from './progressionStore';

export interface PlayerProfile {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  bio?: string;
  countryCode?: string | null;
  customCoverUrl?: string;
  profileRevision?: number;
  mmr: number;
  canViewDetails: boolean;
}
interface PlayerProfileState {
  ownerId: string | null;
  visibilityRevision: number;
  fetchedAt: number;
  userId: string | null;
  player: PlayerProfile | null;
  details: DetailedProfile | null;
  loading: boolean;
  error: boolean;
  detailsError: boolean;
  requestId: number;
  fetch: (userId: string, force?: boolean) => Promise<void>;
  clear: () => void;
}
// Kept separate from the signed-in profile, including during route and account changes.
let pending: Promise<void> | null = null;
export const usePlayerProfileStore = create<PlayerProfileState>((set, get) => ({
  ownerId: null, visibilityRevision: -1, fetchedAt: 0,
  userId: null,
  player: null,
  details: null,
  loading: false,
  error: false,
  detailsError: false,
  requestId: 0,
  fetch: (userId, force = false) => {
    const { ownerId, publicRevision: visibilityRevision } = useProgressionStore.getState();
    if (!ownerId) return Promise.resolve();
    const prior = get();
    // Reuse only a recent intent preload for this viewer and visibility generation.
    if (!force && prior.ownerId === ownerId && prior.visibilityRevision === visibilityRevision && prior.userId === userId) {
      if (prior.loading && pending) return pending;
      if (prior.player && Date.now() - prior.fetchedAt < 10000) return Promise.resolve();
    }
    const requestId = prior.requestId + 1;
    const current = () => get().requestId === requestId && useProgressionStore.getState().ownerId === ownerId
      && useProgressionStore.getState().publicRevision === visibilityRevision;
    set({ userId, ownerId, visibilityRevision, requestId, player: null, details: null, loading: true, error: false, detailsError: false });
    const task = (async () => {
      try {
        const player = await nakama.rpc<PlayerProfile>('get_player_profile', { userId });
        if (!current()) return;
        if (player.userId !== userId) throw new Error('Player identity mismatch');
        set({ player, fetchedAt: Date.now() });
        if (player.canViewDetails) {
          // The shared primary request can finish (and warm art) while stats load separately.
          void (async () => {
            try {
              const details = await nakama.rpc<DetailedProfile>('get_detailed_profile', { userId });
              if (!current()) return;
              if (details.userId !== userId) throw new Error('Player identity mismatch');
              set({ details });
            } catch {
              if (current()) set({ detailsError: true });
            } finally {
              if (current()) set({ loading: false });
            }
          })();
        } else set({ loading: false });
      } catch {
        if (current()) set({ loading: false, error: true, player: null, details: null });
      }
    })();
    pending = task;
    void task.finally(() => { if (pending === task) pending = null; });
    return task;
  },
  clear: () =>
    set((state) => ({
      ownerId: null, visibilityRevision: -1, fetchedAt: 0,
      userId: null,
      player: null,
      details: null,
      loading: false,
      error: false,
      detailsError: false,
      requestId: state.requestId + 1,
    })),
}));

// Account changes and relationship/privacy invalidation immediately discard prefetched data.
useProgressionStore.subscribe((state, prior) => {
  if (state.ownerId !== prior.ownerId || state.publicRevision !== prior.publicRevision) usePlayerProfileStore.getState().clear();
});
