// Local fixture: store callbacks record intent without contacting Nakama.
import { createRoot } from 'react-dom/client';
import i18n from '../src/lib/i18n';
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
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useGameStore } from '../src/stores/gameStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';

const params = new URLSearchParams(location.search);
useAuthStore.persist.setOptions({ name: 'matchmaking-preview-auth' });
useSettingsStore.persist.setOptions({ name: 'matchmaking-preview-settings' });
await i18n.changeLanguage(params.get('lang') || 'en');
const calls: string[] = [];
Object.assign(window, { matchmakingSearchFixture: {
  calls,
  elapsed(seconds: number) { useGameStore.setState({ searchStartTime: Date.now() - seconds * 1000 }); },
  joining(value: boolean) { useGameStore.setState({ matchJoinInProgress: value }); },
} });
useCategoryStore.setState({ categories: [{ id: 'english', name: 'English vocabulary' }] });
useGameStore.setState({
  phase: 'searching', queueMode: 'ranked', matchMode: null, queueParentCategory: 'english',
  queueRatingMode: 'topic', searchStartTime: Date.now() - Number(params.get('elapsed') || 65) * 1000,
  startBotFromSearch: async () => { calls.push('bot'); useGameStore.setState({ matchJoinInProgress: true }); },
  cancelSearching: async () => { calls.push('cancel'); useGameStore.setState({ phase: 'idle' }); },
});
export function Fixture() { useViewportMetrics(); return <SearchingScreen />; }
createRoot(document.getElementById('root')!).render(<Fixture />);
