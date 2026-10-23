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
await prepareFixtureLanguage('en');
const userId = '11111111-1111-4111-8111-111111111111';
useAuthStore.setState({ isAuthenticated: true, isLoading: false, checkStoredSession: async () => true, refreshProfile: async () => {}, user: {
  userId, username: 'learner', displayName: 'Learner', telegramId: 0,
  profile: { mmr: 1200, peakMmr: 1200, gamesPlayed: 23, wins: 13, losses: 8, draws: 2, rankTier: 'silver' },
} });
useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: params.has('reduced'), musicEnabled: false, soundEffectsEnabled: true } }));
useGameStore.setState({ phase: 'idle', connectionState: 'connected' });
nakama.getSession = () => ({ user_id: userId } as NonNullable<ReturnType<typeof nakama.getSession>>);
const categories: Category[] = ['Vocabulary B1 - C2', 'ELS Vocab', 'Geografiya', 'IQ Test'].map((name, i) => ({
  id: ['vocab', 'els', 'geography', 'iq'][i], name, parentId: null, questionsPerMatch: 15, timePerQuestion: 15, effectiveRatingPolicy: params.has('featured') && i === 0 ? 'global' : 'topic',
}));
if (params.has('artwork')) categories.forEach((category, i) => { category.artworkId = `picker-art-${i}`; });
useCategoryStore.setState({ categories: params.has('cold') ? [] : categories, lastFetchedAt: params.has('stale') || params.has('cold') ? null : Date.now() });
let resolveCategories: (value: unknown) => void;
let rejectCategories: (reason: unknown) => void;
let resolveActivity: (value: unknown) => void;
const calls: string[] = [];
const warmups: { at: number; dialogVisible: boolean }[] = [];
const prepareMatch = gameSounds.prepareMatch;
gameSounds.prepareMatch = () => {
  const dialog = document.querySelector('.play-picker-backdrop');
  warmups.push({ at: performance.now(), dialogVisible: !!dialog && Number(getComputedStyle(dialog).opacity) > 0 });
  prepareMatch();
};
nakama.rpc = <T,>(id: string): Promise<T> => {
  calls.push(id);
  if (id === 'get_categories') return new Promise((resolve, reject) => { resolveCategories = resolve; rejectCategories = reject; });
  if (id === 'get_topic_activity') return new Promise(resolve => { resolveActivity = resolve; });
  // Leave unrelated home data, artwork and conduct requests pending to exercise a slow connection.
  return new Promise(() => {});
};
Object.assign(window, { playEntryFixture: {
  calls, warmups,
  resolveCategories: () => resolveCategories({ categories }),
  rejectCategories: () => rejectCategories(new Error('Fixture catalogue unavailable')),
  resolveActivity: () => resolveActivity({ topics: [{ id: 'iq', activeMatches: 3 }], sampled: false, updatedAt: Date.now() }),
  stale: () => useCategoryStore.setState({ lastFetchedAt: null }),
} });
const { default: App } = await import('../src/App');
createRoot(document.getElementById('root')!).render(<App />);
