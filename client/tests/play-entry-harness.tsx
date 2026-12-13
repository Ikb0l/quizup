// Real App routing and category store, with controlled external responses.
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n' // Initialize i18n before app renders
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css'
import '../src/styles/quiz-fonts.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match.css';
import '../src/styles/match-entry.css';
import '../src/styles/match-play.css';
import '../src/styles/match-motion.css';
import '../src/styles/match-experience.css';
import '../src/styles/expressive-fonts.css';
import '../src/styles/match-live.css';
import '../src/styles/topic-presentation.css';
import '../src/styles/social.css';
import '../src/styles/competition.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/activity.css';
import '../src/styles/auth.css';
import '../src/styles/history.css';
import '../src/styles/reports.css';
import '../src/styles/player-follows.css';
import '../src/styles/chat.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-motion.css';
import '../src/styles/product-clarity.css';
import '../src/styles/client-mobile.css';
import '../src/styles/progression.css';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import { useProgressionStore } from '../src/stores/progressionStore';
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useGameStore } from '../src/stores/gameStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import nakama from '../src/shared/lib/nakama';
import { gameSounds } from '../src/lib/audio/useSoundEffects';
import type { Category } from '../src/shared/types/game';

const params = new URLSearchParams(location.search);
useAuthStore.persist.setOptions({ name: 'play-entry-preview-auth' });
useSettingsStore.persist.setOptions({ name: 'play-entry-preview-settings' });
await prepareFixtureLanguage(params.get('lang') || 'en');
const userId = '11111111-1111-4111-8111-111111111111';
useAuthStore.setState({ isAuthenticated: true, isLoading: false, checkStoredSession: async () => true, refreshProfile: async () => {}, user: {
  userId, username: 'learner', displayName: 'Learner', telegramId: 0,
  profile: { mmr: 1200, peakMmr: 1200, gamesPlayed: 23, wins: 13, losses: 8, draws: 2, rankTier: 'silver' },
} });
useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: params.has('reduced'), musicEnabled: false, soundEffectsEnabled: true } }));
useGameStore.setState({ phase: 'idle', connectionState: 'connected' });
nakama.getSession = () => ({ user_id: userId } as NonNullable<ReturnType<typeof nakama.getSession>>);
nakama.followUsers = async () => {};
nakama.unfollowUsers = async () => {};
const categories: Category[] = ['Vocabulary B1 - C2', 'ELS Vocab', 'Geografiya', 'IQ Test'].map((name, i) => ({
  id: ['vocab', 'els', 'geography', 'iq'][i], name, parentId: null, questionsPerMatch: 15, timePerQuestion: 15, effectiveRatingPolicy: params.has('featured') && i === 0 ? 'global' : 'topic',
}));
if (params.has('artwork')) categories.forEach((category, i) => { category.artworkId = `picker-art-${i}`; });
if (params.has('discovery')) {
  categories[3].effectiveRatingPolicy = 'learning';
  categories.push(...[30, 60, 90, 120, 150, 180].map(number => ({
    id: 'els' + number, parentId: 'els', name: 'ELS ' + number, icon: '📖',
    categoryType: 'vocabulary' as const, effectiveRatingPolicy: 'topic' as const,
    questionsPerMatch: 15, timePerQuestion: 25,
  })));
}
useCategoryStore.setState({ categories: params.has('cold') ? [] : categories, lastFetchedAt: params.has('stale') || params.has('cold') ? null : Date.now() });
let resolveCategories: (value: unknown) => void;
let rejectCategories: (reason: unknown) => void;
let resolveActivity: (value: unknown) => void;
let resolveLiveInvite: (value: unknown) => void;
let rejectFriends: (reason: unknown) => void;
const calls: string[] = [];
const warmups: { at: number; dialogVisible: boolean }[] = [];
const prepareMatch = gameSounds.prepareMatch;
gameSounds.prepareMatch = () => {
  const dialog = document.querySelector('.play-picker-backdrop');
  warmups.push({ at: performance.now(), dialogVisible: !!dialog && Number(getComputedStyle(dialog).opacity) > 0 });
  prepareMatch();
};
const botPreferences = { pushNotifications: false, quietHoursEnabled: true, quietHoursStart: 17, quietHoursEnd: 2 };
nakama.rpc = <T,>(id: string, payload?: unknown): Promise<T> => {
  calls.push(id);
  if (params.has('botMute') && ['get_notification_preferences', 'update_notification_preferences'].includes(id)) {
    if (id === 'update_notification_preferences') Object.assign(botPreferences, payload);
    return Promise.resolve({ stored: true, preferences: { ...botPreferences } } as T);
  }
  if (id === 'get_match_archive' && params.has('recent')) return Promise.resolve({ matches: [
    { category: 'retired', result: 'win' }, { category: 'els', result: 'win' }, { category: 'els30', result: 'cancelled' },
    { category: 'els90', result: 'completed' }, { category: 'els90', result: 'win' },
    { category: 'geography', result: 'loss' }, { category: 'els120', result: 'win' },
  ] } as T);
  if (id === 'challenge_friend') return new Promise(resolve => { resolveLiveInvite = resolve; });
  if (id === 'get_friends' && params.has('pendingFriends')) return new Promise((_, reject) => { rejectFriends = reject; });
  if (id === 'get_friends' && params.has('emptyFriends')) return Promise.resolve({ friends: [] } as T);
  if (id === 'get_friends' && params.has('recent')) return Promise.resolve({ friends: [
    { userId: 'peer-a', displayName: 'Laylo', username: 'laylo', online: false },
    { userId: 'peer-b', displayName: 'Akmal', username: 'akmal', online: true },
  ] } as T);
  if (id === 'get_categories') return new Promise((resolve, reject) => { resolveCategories = resolve; rejectCategories = reject; });
  if (id === 'get_topic_activity') return new Promise(resolve => { resolveActivity = resolve; });
  if (params.has('discovery')) {
    if (id === 'get_topic_follows') return Promise.resolve({ topicIds: ['els90'] } as T);
    if (id === 'get_leaderboard') return Promise.resolve({ leaderboardId: 'preview', records: [] } as T);
  }
  // Leave unrelated home data, artwork and conduct requests pending to exercise a slow connection.
  return new Promise(() => {});
};
Object.assign(window, { playEntryFixture: {
  calls, warmups, botPreferences,
  progress: () => useProgressionStore.setState({
    ownerId: userId, snapshot: {
      schemaVersion: 1, epochId: 'preview', revision: 1, enabled: true, status: 'ready', startedAt: null,
      overall: { level: 5, xp: 350, levelStartXp: 300, nextLevelXp: 425, xpIntoLevel: 50, xpRemaining: 75, maxLevel: 30 },
      daily: { earned: 0, cap: 1000, secondaryEarned: 0, secondaryCap: 300, bonusGranted: false, resetsAt: '' },
      preferences: { showPublicProgression: true, topicProgressVisibility: 'friends', achievementCollectionVisibility: 'friends',
        celebrationsEnabled: false, achievementNotifications: false },
      selections: { titleId: null, frameId: null, coverId: null, showcaseIds: [] },
      counters: {}, pendingCount: 0, unseenCount: 0, nextMilestone: null, featured: [],
    },
    loaded: { topics: true }, topics: [{ topicId: 'uuid-els90', categoryKey: 'els90', archived: false, name: 'ELS 90',
      progress: { level: 4, xp: 280, levelStartXp: 200, nextLevelXp: 300, xpIntoLevel: 80, xpRemaining: 20, maxLevel: 30 }}],
  }),
  refreshTopics: (remove?: string, changedPolicy?: string) => resolveCategories({
    categories: categories.filter(category => category.id !== remove)
      .map(category => category.id === changedPolicy ? { ...category, effectiveRatingPolicy: 'global' } : category),
  }),
  emptyTopics: () => resolveCategories({ categories: [] }),
  resolveCategories: (rules?: Pick<Category, 'questionsPerMatch' | 'timePerQuestion'>) =>
    resolveCategories({ categories: categories.map(category => ({ ...category, ...rules })) }),
  completeLiveInvite: () => resolveLiveInvite({ challengeId: 'fixture-invite' }),
  rejectFriends: () => {
    params.delete('pendingFriends');
    rejectFriends(new Error('Fixture friends unavailable'));
  },
  rejectCategories: () => rejectCategories(new Error('Fixture catalogue unavailable')),
  resolveActivity: () => resolveActivity({ topics: [{ id: 'iq', activeMatches: 3 }], sampled: false, updatedAt: Date.now() }),
  stale: () => useCategoryStore.setState({ lastFetchedAt: null }),
} });
const { default: App } = await import('../src/App');
createRoot(document.getElementById('root')!).render(<App />);
