import { adminSignInMessage } from '../lib/errors';
// Admin authentication store using Zustand
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { adminNakama, type AdminAuthResponse } from '../lib/nakama';
import { telegram } from '../lib/telegram';
import { adminQueryClient } from '../lib/queryClient';

interface AdminAuthState {
  // State
  admin: AdminAuthResponse | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  isTelegramMiniApp: boolean;

  // Actions
  authenticate: (initData: string) => Promise<void>;
  authenticateWithTelegram: () => Promise<void>;
  loginWithToken: (telegramId: number, adminToken: string) => Promise<void>;
  checkSession: () => Promise<boolean>;
  logout: () => void;
  invalidateSession: () => void;
  clearError: () => void;
}

let checkSessionPromise: Promise<boolean> | null = null;
let authEpoch = 0;

export const useAdminAuthStore = create<AdminAuthState>()(
  persist(
    (set) => ({
      // Initial state
      admin: null,
      isAuthenticated: false,
      isLoading: true,
      error: null,
      isTelegramMiniApp: telegram.isAvailable,

      // Authenticate using Telegram initData (manual)
      authenticate: async (initData: string) => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          const adminInfo = await adminNakama.authenticateAdmin(initData);
          if (epoch !== authEpoch) return;
          adminNakama.saveSession();

          set({
            admin: adminInfo,
            isAuthenticated: true,
            isLoading: false,
            error: null,
          });
        } catch (error) {
          const message = await adminSignInMessage(error, 'telegram');
          if (epoch !== authEpoch) return;
          console.error('Admin authentication failed:', error);
          set({
            admin: null,
            isAuthenticated: false,
            isLoading: false,
            error: message,
          });
          throw error;
        }
      },

      // Authenticate automatically using Telegram Mini App initData
      authenticateWithTelegram: async () => {
        const epoch = ++authEpoch;
        if (!telegram.isAvailable) {
          set({ isLoading: false, isTelegramMiniApp: false });
          return;
        }

        set({ isLoading: true, error: null, isTelegramMiniApp: true });

        try {
          const initData = telegram.initData;
          if (!initData) {
            throw new Error('No Telegram initData available');
          }

          const adminInfo = await adminNakama.authenticateAdmin(initData);
          if (epoch !== authEpoch) return;
          adminNakama.saveSession();

          // Signal Telegram that the app is ready
          telegram.ready();
          telegram.expand();

          set({
            admin: adminInfo,
            isAuthenticated: true,
            isLoading: false,
            error: null,
          });
        } catch (error) {
          const message = await adminSignInMessage(error, 'telegram');
          if (epoch !== authEpoch) return;
          console.error('Telegram Mini App authentication failed:', error);
          set({
            admin: null,
            isAuthenticated: false,
            isLoading: false,
            error: message,
          });
          throw error;
        }
      },

      // Admin token login (server-validated)
      loginWithToken: async (telegramId: number, adminToken: string) => {
        const epoch = ++authEpoch;
        set({ isLoading: true, error: null });

        try {
          const adminInfo = await adminNakama.authenticateAdminWithToken(telegramId, adminToken);
          if (epoch !== authEpoch) return;
          adminNakama.saveSession();

          set({
            admin: adminInfo,
            isAuthenticated: true,
            isLoading: false,
            error: null,
          });
        } catch (error) {
          const message = await adminSignInMessage(error, 'token');
          if (epoch !== authEpoch) return;
          console.error('Admin token login failed:', error);
          set({
            admin: null,
            isAuthenticated: false,
            isLoading: false,
            error: message,
          });
          throw error;
        }
      },

      // Check if existing session is valid, or auto-authenticate via Telegram Mini App
      checkSession: async () => {
        if (checkSessionPromise) {
          return checkSessionPromise;
        }

        const epoch = ++authEpoch;
        const pending = (async () => {
          set({ isLoading: true, isTelegramMiniApp: telegram.isAvailable });

          // If running as Telegram Mini App, authenticate with initData
          if (telegram.isAvailable && telegram.initData) {
            try {
              const adminInfo = await adminNakama.authenticateAdmin(telegram.initData);
              if (epoch !== authEpoch) return false;
              adminNakama.saveSession();

              // Signal Telegram that the app is ready
              telegram.ready();
              telegram.expand();

              set({
                admin: adminInfo,
                isAuthenticated: true,
                isLoading: false,
              });
              return true;
            } catch (error) {
              const message = await adminSignInMessage(error, 'telegram');
              if (epoch !== authEpoch) return false;
              console.error('Telegram Mini App auth failed:', error);
              set({
                admin: null,
                isAuthenticated: false,
                isLoading: false,
                error: message,
              });
              return false;
            }
          }

          // Otherwise, try to restore existing session
          try {
            const restored = await adminNakama.restoreSession();
            if (epoch !== authEpoch) return false;
            if (restored) {
              const adminInfo = adminNakama.getAdminInfo();
              set({
                admin: adminInfo,
                isAuthenticated: true,
                isLoading: false,
              });
              return true;
            }
          } catch (error) {
            if (epoch !== authEpoch) return false;
            console.error('Session check failed:', error);
          }

          if (epoch !== authEpoch) return false;
          set({
            admin: null,
            isAuthenticated: false,
            isLoading: false,
          });
          return false;
        })();
        checkSessionPromise = pending;

        try {
          return await pending;
        } finally {
          if (checkSessionPromise === pending) checkSessionPromise = null;
        }
      },

      // Logout
      logout: () => {
        ++authEpoch;
        checkSessionPromise = null;
        adminNakama.logout();
        set({
          admin: null,
          isAuthenticated: false,
          isLoading: false,
          error: null,
        });

        // If in Telegram Mini App, close the app
        if (telegram.isAvailable) {
          telegram.close();
        }
      },

      // SDK authentication loss also cancels pending authentication work. This
      // path does not call back into the SDK or close a Telegram Mini App.
      invalidateSession: () => {
        ++authEpoch;
        checkSessionPromise = null;
        set({ admin: null, isAuthenticated: false, isLoading: false,
          error: 'Your admin session ended. Please log in again.' });
      },

      // Clear error
      clearError: () => {
        set({ error: null });
      },
    }),
    {
      name: 'admin-auth-storage',
      partialize: (state) => ({
        admin: state.admin,
      }),
    }
  )
);

adminNakama.onAuthLoss(() => useAdminAuthStore.getState().invalidateSession());

// Every admin cache belongs to the authenticated session. Cancel before removal
// so pending queries cannot repopulate another account's cache.
useAdminAuthStore.subscribe((state, previous) => {
  if (state.admin?.userId !== previous.admin?.userId || state.isAuthenticated !== previous.isAuthenticated
    || state.admin?.capabilities.join(',') !== previous.admin?.capabilities.join(',')) {
    void adminQueryClient.cancelQueries({ queryKey: ['admin'] });
    adminQueryClient.removeQueries({ queryKey: ['admin'] });
  }
});

export default useAdminAuthStore;
