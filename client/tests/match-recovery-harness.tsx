import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match-play.css';
import { ActiveMatchPopup, ResumeMatchPopup } from '../src/overlays/GameOverlays';
import { useAuthStore, type AuthUser } from '../src/stores/authStore';
import { useGameStore } from '../src/stores/gameStore';
import nakama from '../src/shared/lib/nakama';

await changeLanguage('en');
useAuthStore.persist.setOptions({ name: 'match-recovery-fixture-auth' });
const owner = '11111111-1111-4111-8111-111111111111';
const matchId = '22222222-2222-4222-8222-222222222222.old-node';
let currentOwner: string | null = owner;
let mode = new URLSearchParams(location.search).get('mode') || 'missing';
let resolveDelayed: ((value: unknown) => void) | null = null;
let checks = 0, joins = 0;
const user = (id: string): AuthUser => ({ userId: id, username: 'fixture', telegramId: 0, displayName: 'Fixture', photoUrl: '',
  profile: { mmr: 1000, peakMmr: 1000, gamesPlayed: 0, wins: 0, losses: 0, draws: 0, rankTier: 'bronze' } });
nakama.getSession = () => currentOwner ? { user_id: currentOwner } as NonNullable<ReturnType<typeof nakama.getSession>> : null;
nakama.getConnectionState = () => 'connected';
nakama.getSocket = () => ({}) as ReturnType<typeof nakama.getSocket>;
nakama.getCurrentMatchId = () => null;
nakama.clearMatchEventCallbacks = () => {};
nakama.setMatchEventCallbacks = () => {};
nakama.requestTimeSync = async () => {};
nakama.joinMatch = async () => { joins++; };
nakama.rpc = (async (name: string) => {
  if (name === 'check_active_tournament_match') return { hasActiveMatch: false };
  if (name !== 'get_match_result') return {};
  checks++;
  if (mode === 'network') throw { message: 'Network unavailable', code: 14 };
  if (mode === 'delayed') return new Promise(resolve => { resolveDelayed = resolve; });
  if (mode === 'active') return { accepted: false, pending: false, active: true, result: null };
  if (mode === 'pending') return { accepted: true, pending: true, active: false, result: null };
  if (mode === 'finished') return { accepted: true, pending: false, active: false, result: { matchId, winnerId: null, finalScores: {}, mmrChanges: {}, playerStats: {}, resultRevision: 1 } };
  return { accepted: false, pending: false, active: false, result: null };
}) as typeof nakama.rpc;
if (!sessionStorage.getItem('match-recovery-seeded')) {
  localStorage.setItem('iqb:active_match', JSON.stringify({ matchId, userId: owner, savedAt: Date.now() - 86400000 }));
  sessionStorage.setItem('match-recovery-seeded', 'true');
}
useAuthStore.setState({ user: user(owner), isAuthenticated: true });
export function Fixture() {
  const account = useAuthStore(state => state.user?.userId);
  const phase = useGameStore(state => state.phase);
  return <><p data-testid="phase">{phase}</p>{account && <><ActiveMatchPopup/><ResumeMatchPopup/></>}</>;
}
const fixture = {
  get checks() { return checks; }, get joins() { return joins; },
  mode(value: string) { mode = value; },
  resolve(value: unknown) { resolveDelayed?.(value); },
  login(id: string = owner) { currentOwner = id; useAuthStore.setState({ user: user(id), isAuthenticated: true }); },
  logout() { currentOwner = null; useAuthStore.setState({ user: null, isAuthenticated: false }); },
  game: useGameStore,
};
Object.assign(window, { matchRecoveryFixture: fixture });
createRoot(document.getElementById('root')!).render(<Fixture/>);
