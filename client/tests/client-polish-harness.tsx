// Local-only layout fixture. Every application read resolves from synthetic data.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage as prepareFixtureLanguage, ensureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css';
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
import '../src/styles/progression.css';
import '../src/styles/client-mobile.css';
import { HomeScreen } from '../src/screens/HomeScreen';
import { TopicsScreen } from '../src/screens/TopicsScreen';
import { TopicDetailScreen } from '../src/screens/TopicDetailScreen';
import { TopicProgressionCard } from '../src/components/progression/ProgressionSurfaces';
import { SettingsScreen } from '../src/components/SettingsScreen';
import { FriendsScreen } from '../src/components/FriendsScreen';
import { LeaderboardScreen } from '../src/components/LeaderboardScreen';
import { TournamentsScreen } from '../src/components/TournamentsScreen';
import { TournamentDetailScreen } from '../src/components/TournamentDetailScreen';
import { TabBar } from '../src/components/ui/TabBar';
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useTopicFollowStore } from '../src/stores/topicFollowStore';
import { useHomeStore } from '../src/stores/homeStore';
import { useTournamentStore, type CurrentTournamentAction, type Tournament } from '../src/stores/tournamentStore';
import { useFriendsStore } from '../src/stores/friendsStore';
import { useLeaderboardStore } from '../src/stores/leaderboardStore';
import { useRankStore } from '../src/stores/rankStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import { useProgressionStore } from '../src/stores/progressionStore';
import { communityKey, useCommunityStore } from '../src/stores/communityStore';
import type { OwnerSnapshot, TopicProgress } from '../src/shared/types/progression';
import nakama from '../src/shared/lib/nakama';

const params = new URLSearchParams(location.search);
const screen = params.get('screen') || 'home';
const long = params.has('long');
const longTopic = 'English grammar and advanced academic vocabulary for confident conversations';
const topicName = long ? longTopic : 'English grammar';
const displayName = long ? 'A learner with a thoughtfully long display name' : 'Learner';
const currentTournamentAction: CurrentTournamentAction | null = params.has('action') ? {
  kind: 'view', label: 'View tournament', tournamentId: 'event-1',
  tournamentName: long ? 'The international learning championship for curious minds' : 'Testing',
} : null;
const categories = [
  { id: 'grammar', name: topicName, description: 'Study careful language choices and everyday examples.', icon: '📚', parentId: null, questionsPerMatch: 15, timePerQuestion: 15 },
  { id: 'science', name: long ? 'Science, invention and how the natural world works' : 'Science', icon: '🔬', parentId: null },
  { id: 'history', name: 'World history', icon: '🌍', parentId: null },
  ...Array.from({ length: 10 }, (_, i) => ({ id: `child-${i}`, name: long ? `Practice topic ${i + 1}: thoughtful conversations and vocabulary` : `Practice topic ${i + 1}`, icon: '📖', parentId: params.has('progress') ? 'science' : 'grammar' })),
];
const tournament: Tournament = {
  id: 'event-1', name: long ? 'The international learning championship for curious minds' : 'Learning championship',
  description: 'A friendly tournament for every learner.', format: 'single_elimination', bracketSize: 16,
  category: 'grammar', minMmr: 0, maxMmr: 3000, questionCount: 10,
  registrationStart: '2026-09-20T10:00:00Z', registrationEnd: '2026-09-28T10:00:00Z', tournamentStart: '2026-09-29T10:00:00Z',
  status: 'registration', currentRound: 0, rewards: {}, allowSpectators: true, participantCount: 4, registeredCount: 4, isRegistered: false,
};

// Dictionaries are static application assets. Load every supported language
// before the fixture blocks network reads so switches exercise real copy.
await ensureLanguage('en');
await ensureLanguage('uz');
await prepareFixtureLanguage(params.get('lang') === 'uz' ? 'uz' : 'en');
// Disallow accidental live API requests in this fixture.
window.fetch = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
nakama.rpc = async <T,>(id: string): Promise<T> => {
  const responses: Record<string, unknown> = {
    get_categories: { categories }, get_topic_follows: { topicIds: ['grammar', 'science'] },
    announcements_read: params.has('bad-announcements') ? {} : { items: [], hasMore: false, nextCursor: null },
    get_home_config: { banners: [], featuredCategories: [{ categoryKey: 'grammar', name: topicName }], featuredTournaments: [{ id: tournament.id, name: tournament.name, status: tournament.status }], sections: [{ sectionKey: 'featured_categories', name: '', displayOrder: 1 }, { sectionKey: 'featured_tournaments', name: '', displayOrder: 2 }] },
    get_current_tournament_action: { action: null }, get_category_mmr: { gamesPlayed: 8, wins: 5, losses: 3, mmr: 1040 },
    get_friends: { friends: [{ userId: 'friend-1', username: 'learning_friend', displayName: long ? 'A friend with a surprisingly long name' : 'Learning friend', online: true, mmr: 1180, rankTier: 'silver' }] },
    get_friend_requests: { incoming: [], outgoing: [] }, get_blocked_users: { blockedUsers: [] }, get_activity_feed: { items: [] },
    get_player_follows: { userId: 'learner-1', followerCount: 4, followingCount: 6, following: false, followsYou: false },
    get_my_referral_code: { code: 'TESTONLY' }, get_rank_tiers: { tiers: [] },
    get_leaderboard: { leaderboardId: 'fixture', records: [
      { ownerId: 'a', username: long ? 'A competitor with a thoughtful long display name' : 'Ada', score: 2200, rank: 1 },
      { ownerId: 'b', username: 'Bea', score: 2050, rank: 2 },
      { ownerId: 'c', username: 'Cai', score: 1930, rank: 3 },
      { ownerId: 'learner-1', username: displayName, score: 1600, rank: 4 },
    ], total: 4, hasMore: false },
    get_tournaments: { tournaments: [tournament], hasMore: false }, get_my_tournaments: { tournaments: [], hasMore: false },
    get_tournament_details: { tournament, participants: [], matches: [] }, get_spectator_matches: { matches: [] },
  };
  return (responses[id] || {}) as T;
};
useAuthStore.setState({ user: { userId: 'learner-1', username: 'learner', displayName, telegramId: 1, photoUrl: '', profile: { mmr: 1000, peakMmr: 1000, gamesPlayed: 12, wins: 7, losses: 5, draws: 0, rankTier: 'bronze' } }, myReferralCode: { code: 'TESTONLY' } });
useCategoryStore.setState({ categories, lastFetchedAt: Date.now(), fetchCategories: async () => {} });
useTopicFollowStore.setState({ userId: 'learner-1', topicIds: ['grammar', 'science'], loaded: true, fetch: async () => {} });
useHomeStore.setState({ config: { banners: [], featuredCategories: [{ categoryKey: 'grammar', name: topicName }], featuredTournaments: [{ id: tournament.id, name: tournament.name, status: tournament.status }], sections: [{ sectionKey: 'featured_categories', name: '', displayOrder: 1 }, { sectionKey: 'featured_tournaments', name: '', displayOrder: 2 }] }, fetchHomeConfig: async () => {} });
if (params.has('quick')) useHomeStore.setState(state => ({ config: { ...state.config!, sections: [
  { sectionKey: 'quick_match', name: '', displayOrder: 1 }, { sectionKey: 'leaderboard_preview', name: '', displayOrder: 2 },
] } }));
useTournamentStore.setState({ tournaments: [tournament], currentTournament: { tournament, participants: [], matches: [] }, currentTournamentAction, fetchCurrentTournamentAction: async () => null, fetchTournaments: async () => {}, fetchTournamentDetails: async () => {}, fetchMyTournaments: async () => {}, fetchMyResults: async () => {}, fetchSpectatorMatches: async () => {} });
useFriendsStore.setState({ friends: [{ id: 'friend-1', username: 'learning_friend', displayName: long ? 'A friend with a surprisingly long name' : 'Learning friend', online: true, mmr: 1180, rankTier: 'silver' }], fetchFriends: async () => {}, fetchRequests: async () => {}, fetchBlockedUsers: async () => {}, fetchActivityFeed: async () => {} });
useLeaderboardStore.setState({ currentQuery: { scope: 'global', timeframe: 'all', categoryId: null }, leaderboardsByKey: { 'global:all:': { leaderboardId: 'fixture', records: [
  { ownerId: 'a', username: long ? 'A competitor with a thoughtful long display name' : 'Ada', score: 2200, rank: 1 },
  { ownerId: 'b', username: 'Bea', score: 2050, rank: 2 }, { ownerId: 'c', username: 'Cai', score: 1930, rank: 3 },
  { ownerId: 'learner-1', username: displayName, score: 1600, rank: 4 },
], total: 4, hasMore: false } }, setQuery: () => {}, reset: () => {}, fetchLeaderboard: async () => {} });
useRankStore.setState({ fetchRankTiers: async () => {} });
if (params.has('progress')) {
  const overall = { xp: 41160, level: 50, levelStartXp: 41000, nextLevelXp: null, xpIntoLevel: 160, xpRemaining: 0, maxLevel: 50 };
  const snapshot: OwnerSnapshot = {
    schemaVersion: 1, enabled: true, status: 'ready', epochId: 'fixture', revision: 1, startedAt: '2026-09-01T00:00:00Z', overall,
    selections: { titleId: null, frameId: null, coverId: null, showcaseIds: [] },
    preferences: { showPublicProgression: true, topicProgressVisibility: 'friends', achievementCollectionVisibility: 'friends', celebrationsEnabled: true, achievementNotifications: true },
    counters: {}, pendingCount: 0, unseenCount: 0, daily: { earned: 0, cap: 3000, secondaryEarned: 0, secondaryCap: 1000, bonusGranted: false, resetsAt: '2026-09-25T00:00:00Z' },
    nextMilestone: null, featured: [],
  };
  const topics: TopicProgress[] = [{ topicId: 'grammar', categoryKey: 'grammar', name: topicName, archived: false, progress: overall }];
  useProgressionStore.setState({ ownerId: 'learner-1', snapshot, topics, loaded: { topics: true }, loadTopicIds: async () => {} });
  useCommunityStore.setState({ entries: { [communityKey({ view: 'config' })]: {
    data: { enabled: true, writeEnabled: true, revision: 1, topics: [{ id: 'grammar', key: 'grammar', name: topicName, active: true, communityEnabled: true, approvalRequired: false, canPost: true, revision: 1 }], actor: { trusted: true, canWrite: true, restriction: null } },
    loading: false, error: null, stale: false,
  } } });
}
const noop = () => {};
const topicActionCalls: Array<{ id: string; mode: 'ranked' | 'practice' } | 'friends'> = [];
Object.assign(window, { topicActionCalls });
Object.assign(window, { pageCacheFixture: { categories: useCategoryStore, rankings: useLeaderboardStore, tournaments: useTournamentStore } });
const screenNode = screen === 'topics' ? <TopicsScreen onOpenTopic={noop} />
  : screen === 'topic' ? <TopicDetailScreen topicId="grammar" onBack={noop} onPlay={(id, mode) => topicActionCalls.push({ id, mode })} onRankings={noop} onOpenTopic={noop} onFriends={() => topicActionCalls.push('friends')} onOpenPlayer={noop} />
  : screen === 'topic-progress-light' ? <main id="progression-screen" className="discovery arena progression-page"><div className="discovery-wrap"><TopicProgressionCard topicId="grammar" /></div></main>
  : screen === 'settings' ? <SettingsScreen onBack={noop} onOpenProfile={noop} onOpenReports={noop} />
  : screen === 'people' ? <FriendsScreen onBack={noop} onOpenPlayer={noop} />
  : screen === 'rankings' ? <LeaderboardScreen onBack={noop} onOpenPlayer={noop} onOpenSeason={noop} onOpenPlay={noop} />
  : screen === 'tournaments' ? <TournamentsScreen onBack={noop} onViewTournament={noop} />
  : screen === 'tournament' ? <TournamentDetailScreen tournamentId="event-1" onBack={noop} onOpenPlayer={noop} />
  : <HomeScreen onOpenSettings={noop} onOpenTournaments={noop} onOpenTournamentDetail={noop} onOpenNotifications={noop} onOpenTopics={noop} onOpenTopic={noop} onOpenPlay={noop} onOpenRankings={noop} onOpenSeason={noop} onOpenFriends={noop} onOpenProfile={noop} />;
export function Fixture() {
  useViewportMetrics();
  const settings = useSettingsStore((state) => state.settings);
  const hasNavigation = screen !== 'settings' && screen !== 'tournament';
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('reduced-motion', settings.reducedMotion);
    root.classList.toggle('high-contrast', settings.highContrast);
  }, [settings.reducedMotion, settings.highContrast]);
  useEffect(() => {
    if (hasNavigation) document.documentElement.style.removeProperty('--tabbar-offset');
    else document.documentElement.style.setProperty('--tabbar-offset', '0px');
  }, [hasNavigation]);
  return <>{screenNode}{hasNavigation && <TabBar activeTab={screen === 'home' ? 'play' : screen === 'topics' || screen === 'topic' ? 'topics' : screen === 'people' ? 'friends' : screen === 'rankings' ? 'leaderboard' : 'tournaments'} onTabChange={noop} />}</>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
