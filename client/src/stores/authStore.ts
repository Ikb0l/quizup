import { useSeasonStore } from './seasonStore';
import { useChampionshipStore, useChampionshipHonorsStore } from './championshipStore';
// Authentication store using Zustand
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { nakama, isAuthenticationRejected } from '../shared/lib/nakama';
import { telegram } from '../shared/lib/telegram';
import type { ReferralCodeInfo, TelegramLoginPayload } from '../shared/lib/nakama';
import { useTournamentStore } from './tournamentStore';
import { useProfileStore } from './profileStore';
import { useLeaderboardStore } from './leaderboardStore';

export type AuthProvider = 'telegram' | 'web' | null;
// Retain HTTP status when the SDK supplies a generic or empty response body.
function authFailureText(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : fallback;
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return `${message} (${error.status})`;
  }
  return message;
}

let authEpoch = 0;
let profileRefreshGeneration = 0;
const safeStorage = (operation: () => void) => { try { operation(); } catch { /* In-memory auth remains usable. */ } };
const safeStoredProvider = () => { try { return localStorage.getItem('auth_provider'); } catch { return null; } };

export interface AuthUser {
  userId: string;
  username: string;
  telegramId: number;
  displayName: string;
  photoUrl: string;
  bio?: string;
  countryCode?: string | null;
  customCoverUrl?: string;
  profileRevision?: number;
  profile: {
    mmr: number;
    gamesPlayed: number;
    wins: number;
    losses: number;
    draws: number;
    rankTier: string;
    peakMmr: number;
  };
}

interface AuthState {
  // State
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isConnected: boolean;
  error: string | null;
  authProvider: AuthProvider;
  myReferralCode: ReferralCodeInfo | null;
  showLoginPage: boolean;

  // Actions
  authenticate: () => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
  setConnected: (connected: boolean) => void;
  refreshProfile: () => Promise<void>;

  // Web auth actions
  bridgeLogin: (bridgeUserId: string, displayName?: string, bridgeToken?: string) => Promise<void>;
  webLogin: (nickname: string, password: string) => Promise<void>;
  webRegister: (nickname: string, password: string, referralCode: string) => Promise<void>;
  telegramWebLogin: (payload: TelegramLoginPayload) => Promise<void>;
  checkStoredSession: () => Promise<boolean>;
  fetchMyReferralCode: () => Promise<void>;
  setShowLoginPage: (show: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      // Initial state
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isConnected: false,
      error: null,
      authProvider: null,
      myReferralCode: null,
      showLoginPage: false,

      // Authenticate using Telegram initData
      authenticate: async () => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          // Get initData from Telegram SDK
          const initData = telegram.initData;

          if (!initData) {
            console.error('[Auth] No initData. DEV:', import.meta.env.DEV);
            throw new Error('This app must be opened from Telegram');
          }

          // Authenticate with server
          const authResult = await nakama.authenticateWithTelegram(initData);
          if (epoch !== authEpoch) return;

          // Transform to AuthUser
          const user: AuthUser = {
            userId: authResult.userId,
            username: authResult.username,
            telegramId: authResult.telegramId,
            displayName: authResult.displayName,
            photoUrl: authResult.photoUrl,
            profile: {
              mmr: authResult.profile.mmr,
              gamesPlayed: authResult.profile.gamesPlayed,
              wins: authResult.profile.wins,
              losses: authResult.profile.losses || 0,
              draws: authResult.profile.draws || 0,
              rankTier: authResult.profile.rankTier,
              peakMmr: authResult.profile.peakMmr ?? authResult.profile.mmr,
            },
          };

          // Connect socket
          await nakama.connect();
          if (epoch !== authEpoch) return;

          set({
            user,
            isAuthenticated: true,
            isLoading: false,
            isConnected: true,
            error: null,
            authProvider: 'telegram',
            showLoginPage: false,
          });
          safeStorage(() => localStorage.setItem('auth_provider', 'telegram'));

          // Signal Telegram that app is ready
          telegram.ready();
        } catch (error) {
          if (epoch !== authEpoch) return;
          set({
            user: null,
            isAuthenticated: false,
            isLoading: false,
            isConnected: false,
            error: authFailureText(error, 'Authentication failed'),
            authProvider: null,
          });
        }
      },

      // Bridge login from external host app
      bridgeLogin: async (bridgeUserId: string, displayName?: string, bridgeToken?: string) => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          const result = await nakama.loginBridge({
            bridgeUserId,
            bridgeToken,
            displayName,
            bridgeDisplayName: displayName,
          });
          if (epoch !== authEpoch) return;
          const fallbackName = displayName || bridgeUserId;
          const preferredName = result.displayName || result.username || fallbackName;

          const user: AuthUser = {
            userId: result.userId || '',
            username: preferredName,
            telegramId: 0,
            displayName: preferredName,
            photoUrl: '',
            profile: {
              mmr: result.globalMmr?.mmr ?? 1000,
              gamesPlayed: result.globalMmr?.gamesPlayed || 0,
              wins: result.globalMmr?.wins || 0,
              losses: result.globalMmr?.losses || 0,
              draws: result.globalMmr?.draws || 0,
              rankTier: result.globalMmr?.rankTier || 'bronze',
              peakMmr: result.globalMmr?.peakMmr ?? result.globalMmr?.mmr ?? 1000,
            },
          };

          await nakama.connect();
          if (epoch !== authEpoch) return;

          set({
            user,
            isAuthenticated: true,
            isLoading: false,
            isConnected: true,
            error: null,
            authProvider: 'web',
            showLoginPage: false,
          });
          safeStorage(() => localStorage.setItem('auth_provider', 'web'));
        } catch (error) {
          if (epoch !== authEpoch) return;
          set({
            isLoading: false,
            error: authFailureText(error, 'Bridge login failed'),
          });
          throw error;
        }
      },

      // Web login
      webLogin: async (nickname: string, password: string) => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          const result = await nakama.loginWeb(nickname, password);
          if (epoch !== authEpoch) return;

          const user: AuthUser = {
            userId: result.userId || '',
            username: result.username || nickname,
            telegramId: 0, // Web users don't have Telegram ID
            displayName: result.displayName || nickname,
            photoUrl: '', // Web users don't have avatar initially
            profile: {
              mmr: result.globalMmr?.mmr ?? 1000,
              gamesPlayed: result.globalMmr?.gamesPlayed || 0,
              wins: result.globalMmr?.wins || 0,
              losses: result.globalMmr?.losses || 0,
              draws: result.globalMmr?.draws || 0,
              rankTier: result.globalMmr?.rankTier || 'bronze',
              peakMmr: result.globalMmr?.peakMmr ?? result.globalMmr?.mmr ?? 1000,
            },
          };

          await nakama.connect();
          if (epoch !== authEpoch) return;

          set({
            user,
            isAuthenticated: true,
            isLoading: false,
            isConnected: true,
            error: null,
            authProvider: 'web',
            showLoginPage: false,
          });
          safeStorage(() => localStorage.setItem('auth_provider', 'web'));
        } catch (error) {
          if (epoch !== authEpoch) return;
          set({
            isLoading: false,
            error: authFailureText(error, 'Login failed'),
          });
          throw error;
        }
      },

      // Web registration
      webRegister: async (nickname: string, password: string, referralCode: string) => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          const result = await nakama.registerWeb(nickname, password, referralCode);
          if (epoch !== authEpoch) return;

          const user: AuthUser = {
            userId: result.userId || '',
            username: result.username || nickname,
            telegramId: 0,
            displayName: result.displayName || nickname,
            photoUrl: '',
            profile: {
              mmr: result.globalMmr?.mmr ?? 1000,
              gamesPlayed: result.globalMmr?.gamesPlayed || 0,
              wins: result.globalMmr?.wins || 0,
              losses: result.globalMmr?.losses || 0,
              draws: result.globalMmr?.draws || 0,
              rankTier: result.globalMmr?.rankTier || 'bronze',
              peakMmr: result.globalMmr?.peakMmr ?? result.globalMmr?.mmr ?? 1000,
            },
          };

          await nakama.connect();
          if (epoch !== authEpoch) return;

          set({
            user,
            isAuthenticated: true,
            isLoading: false,
            isConnected: true,
            error: null,
            authProvider: 'web',
            showLoginPage: false,
            myReferralCode: result.referralCode ? {
              code: result.referralCode,
              maxUses: 10,
              currentUses: 0,
              isActive: true,
              createdAt: new Date().toISOString(),
            } : null,
          });
          safeStorage(() => localStorage.setItem('auth_provider', 'web'));
        } catch (error) {
          if (epoch !== authEpoch) return;
          set({
            isLoading: false,
            error: authFailureText(error, 'Registration failed'),
          });
          throw error;
        }
      },

      // Telegram web login via widget
      telegramWebLogin: async (payload: TelegramLoginPayload) => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          const authResult = await nakama.authenticateWithTelegramLogin(payload);
          if (epoch !== authEpoch) return;

          const user: AuthUser = {
            userId: authResult.userId,
            username: authResult.username,
            telegramId: authResult.telegramId,
            displayName: authResult.displayName,
            photoUrl: authResult.photoUrl,
            profile: {
              mmr: authResult.profile.mmr,
              gamesPlayed: authResult.profile.gamesPlayed,
              wins: authResult.profile.wins,
              losses: authResult.profile.losses || 0,
              draws: authResult.profile.draws || 0,
              rankTier: authResult.profile.rankTier,
              peakMmr: authResult.profile.peakMmr ?? authResult.profile.mmr,
            },
          };

          await nakama.connect();
          if (epoch !== authEpoch) return;

          set({
            user,
            isAuthenticated: true,
            isLoading: false,
            isConnected: true,
            error: null,
            authProvider: 'telegram',
            showLoginPage: false,
          });
          safeStorage(() => localStorage.setItem('auth_provider', 'telegram'));
        } catch (error) {
          if (epoch !== authEpoch) return;
          set({
            isLoading: false,
            error: authFailureText(error, 'Telegram login failed'),
          });
          throw error;
        }
      },

      // Check for stored session (web or Telegram)
      checkStoredSession: async () => {
        const epoch = ++authEpoch;
        set({ user: null, isAuthenticated: false, isConnected: false, myReferralCode: null });
        const preferred = safeStoredProvider();

        const restoreTelegram = async (): Promise<boolean> => {
          if (epoch !== authEpoch) return false;
          if (!nakama.hasStoredTelegramSession()) {
            return false;
          }

          set({ isLoading: true, error: null });

          try {
            const restored = await nakama.restoreTelegramWebSession();
            if (epoch !== authEpoch) return false;
            if (!restored) {
              set({ isLoading: false });
              return false;
            }

            const profile = await nakama.rpc<{
              userId: string;
              username: string;
              displayName: string;
              avatarUrl: string;
              globalMmr: {
                mmr: number;
                gamesPlayed: number;
                wins: number;
                losses: number;
                draws: number;
                rankTier: string;
                peakMmr: number;
              };
            }>('get_profile');
            if (epoch !== authEpoch) return false;

            const telegramId = nakama.getStoredTelegramId() || 0;
            const user: AuthUser = {
              userId: profile.userId,
              username: profile.username,
              telegramId,
              displayName: profile.displayName || profile.username,
              photoUrl: profile.avatarUrl || '',
              profile: {
                mmr: profile.globalMmr.mmr,
                gamesPlayed: profile.globalMmr.gamesPlayed,
                wins: profile.globalMmr.wins,
                losses: profile.globalMmr.losses || 0,
                draws: profile.globalMmr.draws || 0,
                rankTier: profile.globalMmr.rankTier,
                peakMmr: profile.globalMmr.peakMmr ?? profile.globalMmr.mmr,
              },
            };

            await nakama.connect();
            if (epoch !== authEpoch) return false;

            set({
              user,
              isAuthenticated: true,
              isLoading: false,
              isConnected: true,
              error: null,
              authProvider: 'telegram',
              showLoginPage: false,
            });

            safeStorage(() => localStorage.setItem('auth_provider', 'telegram'));
            return true;
          } catch (error) {
            if (epoch !== authEpoch) return false;
            set({ isLoading: false });
            if (isAuthenticationRejected(error)) {
              nakama.clearTelegramWebSession();
              return false;
            }
            throw error;
          }
        };

        const restoreWeb = async (): Promise<boolean> => {
          if (epoch !== authEpoch) return false;
          if (!nakama.hasStoredWebSession()) {
            return false;
          }

          set({ isLoading: true, error: null });

          try {
            const restored = await nakama.restoreWebSession();
            if (epoch !== authEpoch) return false;
            if (!restored) {
              set({ isLoading: false });
              return false;
            }

            const profile = await nakama.rpc<{
              userId: string;
              username: string;
              displayName: string;
              avatarUrl: string;
              globalMmr: {
                mmr: number;
                gamesPlayed: number;
                wins: number;
                losses: number;
                draws: number;
                rankTier: string;
                peakMmr: number;
              };
            }>('get_profile');
            if (epoch !== authEpoch) return false;

            const user: AuthUser = {
              userId: profile.userId,
              username: profile.username,
              telegramId: 0,
              displayName: profile.displayName || profile.username,
              photoUrl: profile.avatarUrl || '',
              profile: {
                mmr: profile.globalMmr.mmr,
                gamesPlayed: profile.globalMmr.gamesPlayed,
                wins: profile.globalMmr.wins,
                losses: profile.globalMmr.losses || 0,
                draws: profile.globalMmr.draws || 0,
                rankTier: profile.globalMmr.rankTier,
                peakMmr: profile.globalMmr.peakMmr ?? profile.globalMmr.mmr,
              },
            };

            await nakama.connect();
            if (epoch !== authEpoch) return false;

            set({
              user,
              isAuthenticated: true,
              isLoading: false,
              isConnected: true,
              error: null,
              authProvider: 'web',
              showLoginPage: false,
            });

            safeStorage(() => localStorage.setItem('auth_provider', 'web'));
            return true;
          } catch (error) {
            if (epoch !== authEpoch) return false;
            set({ isLoading: false });
            if (isAuthenticationRejected(error)) {
              nakama.clearWebSession();
              return false;
            }
            throw error;
          }
        };

        if (preferred === 'telegram') {
          if (await restoreTelegram()) return true;
          if (await restoreWeb()) return true;
          return false;
        }

        if (preferred === 'web') {
          if (await restoreWeb()) return true;
          if (await restoreTelegram()) return true;
          return false;
        }

        if (await restoreTelegram()) return true;
        if (await restoreWeb()) return true;
        return false;
      },

      // Fetch user's referral code
      fetchMyReferralCode: async () => {
        const epoch = authEpoch;
        const owner = get().user?.userId;
        if (!owner) return;
        try {
          const code = await nakama.getMyReferralCode();
          if (epoch === authEpoch && get().user?.userId === owner) set({ myReferralCode: code });
        } catch (error) {
          console.error('Failed to fetch referral code:', error);
        }
      },

      // Show/hide login page
      setShowLoginPage: (show: boolean) => {
        set({ showLoginPage: show });
      },

      // Logout
      logout: async () => {
        ++authEpoch;
        const { authProvider } = get();
        const remoteLogout = authProvider === 'web' ? nakama.logoutWeb() : Promise.resolve();
        const isTelegramApp = telegram.isAvailable && telegram.initData;
        nakama.disconnect();
        safeStorage(() => localStorage.removeItem('nakama_session'));
        if (authProvider === 'web') {
          nakama.clearWebSession();
        } else if (authProvider === 'telegram') {
          nakama.clearTelegramWebSession();
        }
        safeStorage(() => localStorage.removeItem('auth_provider'));
        set({
          user: null,
          isAuthenticated: false,
          isConnected: false,
          error: null,
          authProvider: null,
          myReferralCode: null,
          showLoginPage: !isTelegramApp,
        });
        await remoteLogout.catch(() => undefined);
      },

      // Clear error
      clearError: () => {
        set({ error: null });
      },

      // Set connected state
      setConnected: (connected: boolean) => {
        set({ isConnected: connected });
      },

      // Refresh profile data from server
      refreshProfile: async () => {
        const { user } = get();
        if (!user || !nakama.isAuthenticated()) return;
        const requestUserId = user.userId;
        const epoch = authEpoch;
        const generation = ++profileRefreshGeneration;

        try {
          const profile = await nakama.rpc<{
            userId: string;
            username: string;
            displayName: string;
            avatarUrl: string;
            bio?: string;
            countryCode?: string | null;
            customCoverUrl?: string;
            profileRevision?: number;
            globalMmr: {
              mmr: number;
              gamesPlayed: number;
              wins: number;
              losses: number;
              draws: number;
              rankTier: string;
              peakMmr: number;
            };
          }>('get_profile');

          set((state) => {
            if (epoch !== authEpoch || generation !== profileRefreshGeneration
              || !state.user || state.user.userId !== requestUserId || profile.userId !== requestUserId) {
              return state;
            }
            return {
              user: {
                ...state.user,
                ...((profile.profileRevision ?? 0) >= (state.user.profileRevision ?? 0) ? {
                displayName: profile.displayName || state.user.displayName,
                photoUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : state.user.photoUrl,
                bio: profile.bio || '',
                countryCode: profile.countryCode || null,
                customCoverUrl: profile.customCoverUrl || '',
                profileRevision: profile.profileRevision ?? 0,
                } : {}),
                profile: {
                  mmr: profile.globalMmr.mmr,
                  gamesPlayed: profile.globalMmr.gamesPlayed,
                  wins: profile.globalMmr.wins,
                  losses: profile.globalMmr.losses || 0,
                  draws: profile.globalMmr.draws || 0,
                  rankTier: profile.globalMmr.rankTier,
                  peakMmr: profile.globalMmr.peakMmr ?? profile.globalMmr.mmr,
                },
              },
            };
          });
        } catch (error) {
          console.error('Failed to refresh profile:', error);
        }
      },
    }),
    {
      name: 'beneficial-knowledge-auth-storage',
      partialize: (state) => ({
        user: state.user,
      }),
    }
  )
);

export default useAuthStore;

// Retain loaded pages between visits, but never across authenticated accounts.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.userId !== previous.user?.userId || (previous.isAuthenticated && !state.isAuthenticated)) {
    useProfileStore.getState().clearProfile();
    useLeaderboardStore.getState().reset();
    useTournamentStore.getState().reset();
    useSeasonStore.getState().setOwner(state.user?.userId || null);
    useChampionshipStore.getState().bind(state.user?.userId || null, null);
    useChampionshipHonorsStore.getState().setOwner(state.user?.userId || null);
  }
});
