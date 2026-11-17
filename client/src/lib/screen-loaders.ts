import { createAssetWarmer, canPrefetch, preloadable } from './preload';
import screenUrls, { manifestUrl } from 'virtual:quizup-screen-urls';

export const screens = {
  player: preloadable(() => import('../components/PlayerProfileScreen').then(module => ({ default: module.PlayerProfileScreen }))),
  friends: preloadable(() => import('../components/FriendsScreen').then(module => ({ default: module.FriendsScreen }))),
  leaderboard: preloadable(() => import('../components/LeaderboardScreen')),
  settings: preloadable(() => import('../components/SettingsScreen')),
  profile: preloadable(() => import('../components/ProfileScreen').then(module => ({ default: module.ProfileScreen }))),
  activity: preloadable(() => import('../components/community/CommunityScreen').then(module => ({ default: module.CommunityScreen }))),
  tournaments: preloadable(() => import('../components/TournamentsScreen')),
};

function warmupAllowed() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !document.hidden && canPrefetch(connection);
}
const warmAsset = createAssetWarmer(fetch, warmupAllowed);
const manifest = preloadable(async (): Promise<Record<string, string[]>> => {
  if (!manifestUrl) return {};
  const response = await fetch(manifestUrl, { credentials: 'same-origin', priority: 'low' });
  if (!response.ok) throw new Error('Screen manifest unavailable: ' + response.status);
  return response.json();
});

export function prefetchScreen(screen: string) {
  if (!warmupAllowed() || !Object.hasOwn(screens, screen)) return;
  const entry = screenUrls[screen as keyof typeof screens];
  void warmAsset(entry).catch(() => {});
  const graphUrl = manifestUrl;
  if (graphUrl) void manifest.load().then(graph => {
    if (!warmupAllowed()) return;
    const dependencies = (graph[screen] || []).map(file => new URL(file, graphUrl).href).filter(url => url !== entry);
    return Promise.allSettled(dependencies.map(warmAsset));
  }).catch(() => {});
}

/** Intent events do not navigate, read account data or start API requests. */
export function screenIntent(screen: keyof typeof screens) {
  const prepare = () => prefetchScreen(screen);
  return { onPointerEnter: prepare, onPointerDown: prepare, onFocus: prepare };
}
