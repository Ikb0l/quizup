// Settings Store - User preferences and app settings
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { changeLanguage, type LanguageCode } from '../lib/i18n';
import { requestNotificationPermission } from '../lib/notifications';
import nakama from '../shared/lib/nakama';
import { useAuthStore } from './authStore';
import { useProfileStore } from './profileStore';

export interface UserSettings {
  // Sound settings
  soundEffectsEnabled: boolean;
  soundEffectsVolume: number;
  musicEnabled: boolean;
  musicVolume: number;

  // Haptics
  hapticsEnabled: boolean;

  // Notifications
  pushNotifications: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: number;
  quietHoursEnd: number;
  matchFoundNotification: boolean;
  tournamentNotification: boolean;
  friendRequestNotification: boolean;
  challengeNotification: boolean;
  categoryNotification: boolean;
  onlineThresholdNotification: boolean;

  // Gameplay
  showTimer: boolean;
  showOpponentProgress: boolean;
  autoQueue: boolean;

  // Display
  reducedMotion: boolean;
  highContrast: boolean;

  // Language
  language: LanguageCode;
}

export interface ProfileEdit {
  displayName: string;
  avatarUrl: string;
}

interface SettingsState {
  // Settings
  settings: UserSettings;
  notificationSaving: boolean;
  notificationError: boolean;
  notificationRequestId: number;
  notificationOwnerId: string | null;
  setNotificationOwner: (ownerId: string | null) => void;
  saveNotificationPreferences: (preferences: Partial<UserSettings>) => Promise<void>;

  // Profile editing
  isEditingProfile: boolean;
  profileDraft: ProfileEdit | null;
  isSavingProfile: boolean;

  // Actions
  updateSetting: <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => void;
  syncNotificationPreferences: () => Promise<void>;
  resetSettings: () => Promise<void>;

  // Profile actions
  startEditingProfile: (currentProfile: ProfileEdit) => void;
  updateProfileDraft: <K extends keyof ProfileEdit>(key: K, value: ProfileEdit[K]) => void;
  saveProfile: () => Promise<void>;
  cancelEditingProfile: () => void;

  // Account actions
  logout: () => Promise<void>;
}

const DEFAULT_SETTINGS: UserSettings = {
  soundEffectsEnabled: true,
  soundEffectsVolume: 80,
  musicEnabled: true,
  musicVolume: 10,
  hapticsEnabled: true,
  pushNotifications: true,
  quietHoursEnabled: false,
  quietHoursStart: 17,
  quietHoursEnd: 2,
  matchFoundNotification: true,
  tournamentNotification: true,
  friendRequestNotification: true,
  challengeNotification: true,
  categoryNotification: true,
  onlineThresholdNotification: true,
  showTimer: true,
  showOpponentProgress: true,
  autoQueue: false,
  reducedMotion: false,
  highContrast: false,
  language: 'uz',
};

const NOTIFICATION_SETTING_KEYS = [
  'pushNotifications',
  'quietHoursEnabled',
  'matchFoundNotification',
  'tournamentNotification',
  'friendRequestNotification',
  'challengeNotification',
  'categoryNotification',
  'onlineThresholdNotification',
] as const;

type NotificationSettingKey = (typeof NOTIFICATION_SETTING_KEYS)[number];

const quietTimes = ['quietHoursStart', 'quietHoursEnd'] as const;

function notificationSettings(source: Partial<UserSettings>): Partial<UserSettings> {
  const updates: Partial<UserSettings> = {};
  for (const key of NOTIFICATION_SETTING_KEYS) {
    if (typeof source[key] === 'boolean') updates[key] = source[key];
  }
  for (const key of quietTimes) {
    const hour = source[key];
    if (typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour < 24) updates[key] = hour;
  }
  return updates;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      // Initial state
      settings: DEFAULT_SETTINGS,
      notificationSaving: false,
      notificationError: false,
      notificationRequestId: 0,
      notificationOwnerId: null,
      isEditingProfile: false,
      profileDraft: null,
      isSavingProfile: false,

      setNotificationOwner: ownerId => {
        if (get().notificationOwnerId === ownerId) return;
        const accountDefaults = notificationSettings(DEFAULT_SETTINGS);
        set({ notificationOwnerId: ownerId, notificationRequestId: get().notificationRequestId + 1,
          notificationSaving: false, notificationError: false,
          settings: { ...get().settings, ...accountDefaults } });
      },

      syncNotificationPreferences: async () => {
        if (get().notificationSaving) return;
        const requestId = get().notificationRequestId + 1;
        set({ notificationRequestId: requestId });
        const userId = useAuthStore.getState().user?.userId;
        if (!userId || get().notificationOwnerId !== userId) return;
        try {
          const result = await nakama.rpc<{ preferences?: Partial<UserSettings>; stored?: boolean }>(
            'get_notification_preferences',
            {}
          );
          if (get().notificationSaving || get().notificationRequestId !== requestId || get().notificationOwnerId !== userId || useAuthStore.getState().user?.userId !== userId) return;
          // Defaults already apply to new players. Writing them here could undo a
          // simultaneous opt-out from a Telegram button on another device.
          const updates = notificationSettings(result?.stored ? result.preferences || {} : DEFAULT_SETTINGS);
          set({ settings: { ...get().settings, ...updates }, notificationError: false });
        } catch (error) {
          if (get().notificationRequestId === requestId) set({ notificationError: true });
          console.warn('Failed to sync notification preferences:', error);
        }
      },

      saveNotificationPreferences: async (preferences) => {
        if (get().notificationSaving) throw new Error('Save in progress');
        const requestId = get().notificationRequestId + 1;
        const userId = useAuthStore.getState().user?.userId;
        if (!userId || get().notificationOwnerId !== userId) throw new Error('Account changed');
        set({ notificationSaving: true, notificationError: false, notificationRequestId: requestId });
        try {
          const result = await nakama.rpc<{ preferences?: Partial<UserSettings> }>(
            'update_notification_preferences', notificationSettings(preferences)
          );
          if (get().notificationRequestId !== requestId || get().notificationOwnerId !== userId || useAuthStore.getState().user?.userId !== userId) return;
          set({ settings: { ...get().settings, ...notificationSettings(preferences), ...notificationSettings(result?.preferences || {}) }, notificationSaving: false });
        } catch (error) {
          if (get().notificationRequestId !== requestId || get().notificationOwnerId !== userId) return;
          set({ notificationSaving: false, notificationError: true });
          throw error;
        }
      },
      updateSetting: (key, value) => {
        if (NOTIFICATION_SETTING_KEYS.includes(key as NotificationSettingKey) || key === 'quietHoursStart' || key === 'quietHoursEnd') {
          if (get().notificationSaving) return;
          if (key === 'quietHoursEnabled' && value === true) {
            const {quietHoursStart, quietHoursEnd} = get().settings;
            void get().saveNotificationPreferences({quietHoursEnabled: true, quietHoursStart, quietHoursEnd}).catch(() => {});
            return;
          }
          if (value === true && (key === 'pushNotifications' || get().settings.pushNotifications)) requestNotificationPermission().catch(() => {});
          void get().saveNotificationPreferences({ [key]: value }).catch(() => {});
          return;
        }
        set({ settings: { ...get().settings, [key]: value } });
        if (key === 'language') changeLanguage(value as LanguageCode);
      },
      resetSettings: async () => {
        const owner = get().notificationOwnerId;
        await get().saveNotificationPreferences(notificationSettings(DEFAULT_SETTINGS));
        if (owner !== get().notificationOwnerId) return;
        set({ settings: { ...DEFAULT_SETTINGS } });
        changeLanguage(DEFAULT_SETTINGS.language);
      },

      startEditingProfile: (currentProfile) => {
        set({
          isEditingProfile: true,
          profileDraft: { ...currentProfile },
        });
      },

      updateProfileDraft: (key, value) => {
        const { profileDraft } = get();
        if (profileDraft) {
          set({
            profileDraft: {
              ...profileDraft,
              [key]: value,
            },
          });
        }
      },

      saveProfile: async () => {
        const { profileDraft } = get();
        if (!profileDraft) return;

        set({ isSavingProfile: true });
        try {
          await nakama.rpc('update_profile', {
            displayName: profileDraft.displayName,
            avatarUrl: profileDraft.avatarUrl,
          });
          set({
            isEditingProfile: false,
            profileDraft: null,
            isSavingProfile: false,
          });
          try {
            const authStore = useAuthStore.getState();
            await authStore.refreshProfile();

            const userId = authStore.user?.userId;
            if (userId) {
              const profileStore = useProfileStore.getState();
              await profileStore.fetchProfile(userId);
              await profileStore.fetchMatchHistory(userId, 0, 8);
            }
          } catch (refreshError) {
            console.warn('Failed to refresh profile after save:', refreshError);
          }
        } catch (error) {
          console.error('Error saving profile:', error);
          set({ isSavingProfile: false });
          throw error;
        }
      },

      cancelEditingProfile: () => {
        set({
          isEditingProfile: false,
          profileDraft: null,
        });
      },

      logout: async () => {
        try {
          nakama.disconnect();
          await useAuthStore.getState().logout();
        } catch (error) {
          console.error('Error logging out:', error);
        }
      },
    }),
    {
      name: 'beneficial-knowledge-settings',
      partialize: (state) => ({ settings: state.settings }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState as Partial<SettingsState>) || {};
        const persistedSettings = (persisted.settings as Partial<UserSettings>) || {};
        return {
          ...currentState,
          ...persisted,
          settings: {
            ...DEFAULT_SETTINGS,
            ...persistedSettings,
          },
        };
      },
      onRehydrateStorage: () => (state) => {
        const lang = state?.settings?.language ?? DEFAULT_SETTINGS.language;
        changeLanguage(lang);
      },
    }
  )
);

export default useSettingsStore;
