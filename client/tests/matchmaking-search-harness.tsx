// Local fixture: store callbacks record intent without contacting Nakama.
import { createRoot } from 'react-dom/client';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match.css';
import '../src/styles/match-entry.css';
import '../src/styles/expressive-fonts.css';
import '../src/styles/match-experience.css';
import '../src/styles/match-live.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-motion.css';
import '../src/styles/product-clarity.css';
import '../src/styles/client-mobile.css';
import { SearchingScreen } from '../src/components/game/SearchingScreen';
import { CountdownScreen, ErrorScreen, QuestionScreen, RoundIntroScreen } from '../src/screens/game/GameScreens';
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useGameStore } from '../src/stores/gameStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';

const params = new URLSearchParams(location.search);
useAuthStore.persist.setOptions({ name: 'matchmaking-preview-auth' });
useSettingsStore.persist.setOptions({ name: 'matchmaking-preview-settings' });
await prepareFixtureLanguage(params.get('lang') || 'en');
const calls: string[] = [];
const selfId = 'search-preview-self';
const opponentId = 'search-preview-opponent';
useAuthStore.setState({ user: { userId: selfId, username: 'learner', displayName: 'Learner', telegramId: 0, photoUrl: '/art/avatars/planet.svg', profile: { mmr: 1200, peakMmr: 1200, gamesPlayed: 5, wins: 3, losses: 2, draws: 0, rankTier: 'silver' } } });
Object.assign(window, { matchmakingSearchFixture: {
  game: useGameStore,
  calls,
  elapsed(seconds: number) { useGameStore.setState({ searchStartTime: Date.now() - seconds * 1000 }); },
  joining(value: boolean) { useGameStore.setState({ matchJoinInProgress: value }); },
  reduced(value: boolean) { useSettingsStore.setState(state => ({settings: {...state.settings, reducedMotion: value}})); },
  found() { useGameStore.setState({ phase: 'matched', matchId: 'search-preview-match', matchJoinInProgress: false, matchMode: 'ranked', players: [] }); },
  countdown() {
    useGameStore.setState({ phase: 'countdown', matchId: 'search-preview-match', countdown: 5, countdownStartedAtMs: Date.now(), countdownEndsAtMs: Date.now() + 5000,
      players: [{ userId: selfId, username: 'Learner', avatarUrl: '/art/avatars/planet.svg', mmr: 1200, rankTier: 'silver', score: 0, hasAnswered: false, connected: true },
        { userId: opponentId, username: 'Real opponent', avatarUrl: '/art/avatars/fox.svg', mmr: 1220, rankTier: 'silver', score: 0, hasAnswered: false, connected: true }] });
  },
  round() { const now = Date.now(); useGameStore.getState().handleRoundIntro({ questionNumber: 1, totalQuestions: 7, category: 'english', startsAtMs: now, endsAtMs: now + 1200, serverTimeMs: now, scores: {} }); },
  question() { const now = Date.now(); useGameStore.getState().handleQuestion({ questionNumber: 1, totalQuestions: 7, question: { id: 'handoff-question', text: 'The first question is ready', options: ['One', 'Two'], difficulty: 'easy' }, timeLimit: 10, timeLimitMs: 10000, questionShownAtMs: now, answersOpenAtMs: now, questionStartTimeMs: now, serverTimeMs: now, answersAvailable: true, scores: {} }); },
} });
useCategoryStore.setState({ categories: [{ id: 'english', name: params.get('topic') || 'English vocabulary' }] });
useGameStore.setState({
  phase: 'searching', queueMode: 'ranked', matchMode: null, queueParentCategory: 'english',
  queueRatingMode: 'topic', searchStartTime: Date.now() - Number(params.get('elapsed') || 65) * 1000,
  startBotFromSearch: async () => { calls.push('bot'); useGameStore.setState({ matchJoinInProgress: true }); },
  cancelSearching: async () => { calls.push('cancel'); useGameStore.setState({ phase: 'idle' }); },
  startSearching: async () => { calls.push('retry'); useGameStore.setState({ matchJoinInProgress: true }); },
  startPractice: async () => { calls.push('practice'); useGameStore.setState({ matchJoinInProgress: true }); },
  ...(params.get('resume') === 'true' ? { queueParentCategory: null, lastMatchId: 'resumable-match', leftIntentionally: false,
    joinDirectMatch: async (matchId: string) => { calls.push('resume:' + matchId); useGameStore.setState({ matchJoinInProgress: true }); } } : {}),
  error: params.has('maintenance') ? 'Error: Ranked play is paused for maintenance at assertSearchUser (index.js:123:11)' :
    'Error: A matchmaking search is already active; cancel it before starting another game at setPlayerGameState (index.js:2661:13(64))',
});
export function Fixture() {
  useViewportMetrics();
  const phase = useGameStore(state => state.phase);
  return params.get('screen') === 'error' ? <ErrorScreen /> : phase === 'countdown' ? <CountdownScreen /> : phase === 'round_intro' ? <RoundIntroScreen /> : phase === 'question' ? <QuestionScreen /> : <SearchingScreen />;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
