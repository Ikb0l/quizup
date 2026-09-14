import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { DetailedProfile } from './profileStore';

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
  userId: string | null;
  player: PlayerProfile | null;
  details: DetailedProfile | null;
  loading: boolean;
  error: boolean;
  detailsError: boolean;
  requestId: number;
  fetch: (userId: string) => Promise<void>;
  clear: () => void;
}
// Kept separate from the signed-in profile, including during route and account changes.
export const usePlayerProfileStore = create<PlayerProfileState>((set, get) => ({
  userId: null,
  player: null,
  details: null,
  loading: false,
  error: false,
  detailsError: false,
  requestId: 0,
  fetch: async (userId) => {
    const requestId = get().requestId + 1;
    set({ userId, requestId, player: null, details: null, loading: true, error: false, detailsError: false });
    try {
      const player = await nakama.rpc<PlayerProfile>('get_player_profile', { userId });
      if (get().requestId !== requestId) return;
      if (player.userId !== userId) throw new Error('Player identity mismatch');
      set({ player });
      if (player.canViewDetails) {
        try {
          const details = await nakama.rpc<DetailedProfile>('get_detailed_profile', { userId });
          if (get().requestId !== requestId) return;
          if (details.userId !== userId) throw new Error('Player identity mismatch');
          set({ details });
        } catch {
          if (get().requestId !== requestId) return;
          set({ detailsError: true });
        }
      }
      set({ loading: false });
    } catch {
      if (get().requestId === requestId) set({ loading: false, error: true, player: null, details: null });
    }
  },
  clear: () =>
    set((state) => ({
      userId: null,
      player: null,
      details: null,
      loading: false,
      error: false,
      detailsError: false,
      requestId: state.requestId + 1,
    })),
}));
