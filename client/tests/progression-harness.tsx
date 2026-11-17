// Local-only browser fixture. All RPCs below are deterministic; no server or account is mutated.
import React, { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FriendsScreen } from '../src/components/FriendsScreen';
import { useProgressionSync } from '../src/hooks/useProgressionSync';
import '../src/lib/i18n';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match.css';
import '../src/styles/match-entry.css';
import '../src/styles/match-play.css';
import '../src/styles/match-motion.css';
import '../src/styles/match-experience.css';
import '../src/styles/match-live.css';
import '../src/styles/social.css';
import '../src/styles/player-follows.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-clarity.css';
import '../src/styles/progression.css';
import { INITIAL_PROGRESSION_CATALOGUE } from '../../server/src/main/progression/catalogue';
import { expandIdentityCatalogue } from '../../server/src/main/progression/identityExpansion';
import type { AchievementItem, OwnerSnapshot, ProgressionCatalogue, ProgressionSelections, Receipt, RewardItem, TopicProgress } from '../src/shared/types/progression';
import { ProfileScreen } from '../src/components/ProfileScreen';
import { SettingsScreen } from '../src/components/SettingsScreen';
import { SEASON_COSMETICS } from '../../server/src/shared/season-cosmetics';
import { PlayerProfileScreen } from '../src/components/PlayerProfileScreen';
import { usePlayerFollowStore } from '../src/stores/playerFollowStore';
import { FollowListModal } from '../src/components/social/FollowListModal';
import { TabBar } from '../src/components/ui/TabBar';
import { ResultsScreen } from '../src/screens/game/GameScreens';
import { useGameStore } from '../src/stores/gameStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import { ProgressionScreen } from '../src/components/progression/ProgressionScreen';
import { ProgressionReceiptCard } from '../src/components/progression/ProgressionReceipt';
import { PublicProgressionPanel } from '../src/components/progression/ProgressionSurfaces';
import { useProgressionStore } from '../src/stores/progressionStore';
import { ProfileEditor } from '../src/components/profile/ProfileEditor';
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useAppNavigation } from '../src/hooks/useAppNavigation';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import nakama from '../src/shared/lib/nakama';
import { useAppAudio } from '../src/lib/audio/useAppAudio';
import { soundManager } from '../src/lib/audio/SoundManager';
import { gameSounds } from '../src/lib/audio/useSoundEffects';
const params = new URLSearchParams(location.search);
useAuthStore.persist.setOptions({ name: 'progression-preview-auth' });
useSettingsStore.persist.setOptions({ name: 'progression-preview-settings' });
if (params.has('sound')) useSettingsStore.setState(state => ({ settings: { ...state.settings, soundEffectsEnabled: true, soundEffectsVolume: 60, musicEnabled: false, hapticsEnabled: false } }));
const catalogue = { ...expandIdentityCatalogue(INITIAL_PROGRESSION_CATALOGUE), enabled: true, startsAt: '2026-09-14T00:00:00Z' } as ProgressionCatalogue;
const ownerId = '11111111-1111-4111-8111-111111111111', sourceId = '22222222-2222-4222-8222-222222222222';
const profile: OwnerSnapshot = { schemaVersion: 1, enabled: !params.has('disabled'), status: 'ready', epochId: 'fixture', revision: 3, startedAt: catalogue.startsAt, overall: params.has('max') ? { xp: 180000, level: 100, levelStartXp: 131175, nextLevelXp: null, xpIntoLevel: 48825, xpRemaining: 0, maxLevel: 100 } : { xp: 610, level: 5, levelStartXp: 550, nextLevelXp: 750, xpIntoLevel: 60, xpRemaining: 140, maxLevel: 100 }, selections: { titleId: 'curious_mind', frameId: null, coverId: null, showcaseIds: ['first_completion_1'] }, preferences: { showPublicProgression: true, topicProgressVisibility: 'friends', achievementCollectionVisibility: 'friends', celebrationsEnabled: true, achievementNotifications: true }, counters: {}, pendingCount: 0, unseenCount: 1, daily: { earned: 112, cap: 3000, secondaryEarned: 0, secondaryCap: 1000, bonusGranted: true, resetsAt: '2026-09-15T00:00:00Z' }, nextMilestone: catalogue.milestones.find(item => item.scope === 'overall' && item.level === 10)!, featured: [] };
const achievements: AchievementItem[] = catalogue.achievements.map((item, index) => ({ ...item, progress: index < 3 ? item.threshold : Math.floor(item.threshold * .4), earned: index < 3, earnedAt: index < 3 ? '2026-09-14T12:00:00Z' : null, featured: index === 0 }));
profile.featured = achievements.slice(0, 1);
if (params.has('empty')) { achievements.forEach(item => { item.earned = false; item.earnedAt = null; item.featured = false; item.progress = 0; }); profile.featured = []; profile.nextMilestone = catalogue.milestones.find(item => item.scope === 'overall' && item.level > 1)!; profile.daily.earned = 0; profile.daily.bonusGranted = false; profile.unseenCount = 0; profile.selections = { titleId: null, frameId: null, coverId: null, showcaseIds: [] }; profile.overall = { xp: 0, level: 1, levelStartXp: 0, nextLevelXp: 100, xpIntoLevel: 0, xpRemaining: 100, maxLevel: 100 }; }
if (params.has('max')) profile.nextMilestone = null;
if (params.has('private-collection')) profile.preferences.achievementCollectionVisibility = 'private';
if (params.has('public-collection')) profile.preferences.achievementCollectionVisibility = 'public';
if (params.has('hidden-progression')) profile.preferences.showPublicProgression = false;
if (params.has('no-featured')) { profile.selections.showcaseIds = []; profile.featured = []; achievements.forEach(item => { item.featured = false; }); }
const topics: TopicProgress[] = [{ topicId: '33333333-3333-4333-8333-333333333333', categoryKey: 'long-topic', name: 'English grammar and advanced academic vocabulary for confident conversations', archived: false, lastActivityAt: '2026-09-14T12:00:00Z', progress: { ...profile.overall, maxLevel: 50 } }, { topicId: '44444444-4444-4444-8444-444444444444', categoryKey: null, name: 'Archived topic', archived: true, progress: { ...profile.overall, xp: 240, level: 2, maxLevel: 50 } }];
const rewards: RewardItem[] = catalogue.rewards.map(item => ({ ...item, instanceId: item.topicLevel ? item.id + ':' + topics[0].topicId : item.id, owned: ['curious_mind', 'coral_outline', 'constellation', 'topic_explorer'].includes(item.id), equipped: item.id === profile.selections.titleId, topicId: item.topicLevel ? topics[0].topicId : null, topicName: item.topicLevel ? topics[0].name : null }));
if (params.has('permanent-collection')) {
  const item = SEASON_COSMETICS.find(value => value.kind === 'title')!;
  const instanceId = 'season:fixture:' + item.id + ':v1';
  profile.collectionEnabled = true;
  profile.selections = { titleId: instanceId, frameId: null, coverId: null, showcaseIds: [] };
  rewards.splice(0, rewards.length, { ...item, instanceId, permanent: true, owned: true, equipped: true, topicId: null, topicName: null });
}
if (params.has('seasonal-profile')) {
  rewards.push(...SEASON_COSMETICS.map(item => ({ ...item, instanceId: item.id, owned: true, equipped: true })));
  profile.selections.titleId = 'season_nocturne_title';
}
if (params.has('frame')) profile.selections.frameId = params.get('frame');
if (params.has('cover')) profile.selections.coverId = params.get('cover');
if (params.has('later-title')) profile.selections.titleId = 'topic_explorer:' + topics[0].topicId;
const receipt: Receipt = { schemaVersion: 1, sourceId, matchId: 'fixture-match', status: params.has('review') ? 'review_required' : params.has('unconfirmed') ? 'unconfirmed' : params.has('pending') ? 'pending' : 'applied', reason: params.has('blocked') ? 'earlier_result_under_review' : null, rulesVersion: catalogue.rulesVersion, catalogueVersion: catalogue.version, revision: 2, completedAt: '2026-09-14T12:00:00Z', overall: { xpBefore: 0, xpAfter: 112, delta: 112, levelBefore: 1, levelAfter: 2, levelStartXp: 100, nextLevelXp: 225, xpRemaining: 113 }, components: [{ key: 'questions', requested: 68, granted: 68 }, { key: 'completion', requested: 14, granted: 14 }, { key: 'competitive_win', requested: 5, granted: 5 }, { key: 'learning_day', requested: 25, granted: 25 }], topics: [{ topicId: topics[0].topicId, name: topics[0].name, delta: 68, xpAfter: 68, levelAfter: 1 }], unlocks: [{ kind: 'title', id: 'curious_mind' }, { kind: 'achievement', id: 'first_completion_1' }], limitations: [] };
// Reward-reveal scenarios use the actual catalogue and never award anything outside this fixture.
const revealAward = achievements.find(item => item.id === params.get('award'));
if (revealAward) {
  for (const item of achievements.filter(item => item.family === revealAward.family && item.threshold <= revealAward.threshold)) { item.earned = true; item.progress = item.threshold; item.earnedAt = receipt.completedAt; }
  receipt.unlocks = [{ kind: 'achievement', id: revealAward.id }, ...revealAward.rewardIds.map(id => ({ kind: 'title' as const, id }))];
  rewards.forEach(reward => { if (revealAward.rewardIds.includes(reward.id)) reward.owned = true; });
}
if (params.has('all-rewards')) rewards.forEach(item => { item.owned = true; });
const cosmetic = rewards.find(item => item.id === params.get('cosmetic'));
if (cosmetic) { cosmetic.owned = true; receipt.unlocks = [{ kind: cosmetic.kind, id: cosmetic.instanceId }]; }
if (params.has('all-awards')) achievements.forEach(item => { item.earned = true; item.progress = item.threshold; item.earnedAt = receipt.completedAt; });
if (params.has('full-showcase')) profile.selections.showcaseIds = ['first_completion_1', 'completed_sessions_10', 'completed_sessions_50'];
if (params.has('no-celebrations')) profile.preferences.celebrationsEnabled = false;
if (params.has('acknowledged')) receipt.acknowledged = true;
if (params.has('corrected')) receipt.correctionSourceId = '66666666-6666-4666-8666-666666666666';
if (params.has('cosmetic-receipt')) receipt.unlocks = [{ kind: 'frame', id: 'coral_outline' }, { kind: 'cover', id: 'constellation' }, { kind: 'title', id: 'topic_explorer:' + topics[0].topicId }];
if (params.has('paged-rewards')) {
  const templates = rewards.filter(item => item.topicId);
  for (let index = 0; index < 20; index++) {
    const topicId = (index + 1).toString(16).padStart(8, '0') + '-3333-4333-8333-333333333333';
    rewards.push(...templates.map(item => ({ ...item, instanceId: item.id + ':' + topicId, topicId, topicName: 'Additional topic ' + index, owned: false, equipped: false })));
  }
}
if (params.has('revoked-title')) rewards.forEach(item => { if (item.id === 'topic_explorer') item.owned = false; });
if (params.has('revoked-award') && revealAward) revealAward.earned = false;
const fixture = { calls: [] as { id: string; payload: Record<string, unknown> }[], failSave: false, failReads: false, failRewardPage: params.has('reward-page-error'), rewardPageDelayMs: 0, failReceiptReads: params.has('receipt-error'), receiptDelayMs: 0, failAchievementReads: params.has('collection-error'), profileDelayMs: Number(params.get('profile-delay')) || 0, identityDelayMs: Number(params.get('identity-delay')) || 0, achievementDelayMs: Number(params.get('achievement-delay')) || 0, publicVisible: true, publicCollections: true, publicRelation: params.has('stranger') ? 'stranger' : 'friend', detailsOpened: 0, autoQueues: 0, saved: [] as ProgressionSelections[], profile, receipt,
  setReceiptStatus: (status: Receipt['status']) => { receipt.status = status; window.dispatchEvent(new CustomEvent('progression:changed', { detail: { revision: 3, sourceId } })); },
  signOut: () => useProgressionStore.getState().setOwner(null),
  revokeVisibility: () => { fixture.publicVisible = false; useProgressionStore.getState().invalidatePublic(); },
  refreshPublic: () => useProgressionStore.getState().invalidatePublic(),
  refreshProgression: () => useProgressionStore.getState().refresh(),
  setReducedMotion: (reducedMotion: boolean) => useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion } })),
  gamePhase: () => useGameStore.getState().phase,
};
Object.assign(window, { progressionFixture: fixture });
const rpc = async (id: string, payload: Record<string, unknown>) => {
  fixture.calls.push({ id, payload });
  if (fixture.failReads && id !== 'update_progression_profile') throw new Error('Offline');
  if (id === 'get_match_archive') return { matches: [], total: 0, categories: [], nextCursor: null };
  if (id === 'get_topic_follows') return { topicIds: [] };
  if (id === 'get_rank_tiers') return { tiers: [] };
  if (id === 'get_categories') return { categories: [] };
  if (id === 'get_friends') return { friends: params.has('friends') ? [{ userId: '55555555-5555-4555-8555-555555555555', username: 'learner', displayName: 'Ikboljon', avatarUrl: '/art/avatars/owl.svg', mmr: 1060, rankTier: 'bronze', online: true }] : [] };
  if (id === 'get_friend_activity') return { activities: [] };
  if (id === 'get_friend_requests') return { incoming: [], outgoing: [] };
  if (id === 'get_blocked_users') return { blockedUsers: [] };
  if (id === 'get_player_follows') return { userId: payload.userId, followerCount: 0, followingCount: 0, following: false, followsYou: false };
  if (id === 'list_player_follows') return { userId: payload.userId, direction: payload.direction, players: [], total: 0, nextCursor: null };
  if (id === 'get_profile_editor') return { userId: ownerId, revision: 1, displayName: 'A learner with a thoughtfully long display name', avatarUrl: '', avatarMode: 'none', telegramAvatarUrl: '', bio: '', countryCode: null, customCoverUrl: '', presets: ['owl', 'fox', 'mountain', 'planet'] };
  if (id === 'get_player_profile') {
    if (fixture.profileDelayMs) await new Promise(resolve => setTimeout(resolve, fixture.profileDelayMs));
    return { userId: payload.userId, displayName: 'Ikboljon', username: 'learner', avatarUrl: '/art/avatars/owl.svg', customCoverUrl: params.has('custom') ? '/assets/progression/cover-open-library.webp' : '', bio: 'Always learning.', countryCode: 'UZ', mmr: 1060, canViewDetails: params.has('friends') };
  }
  if (id === 'get_detailed_profile' && params.has('details-delay')) await new Promise(resolve => setTimeout(resolve, Number(params.get('details-delay'))));
  if (id === 'get_detailed_profile') return { userId: payload.userId || ownerId, username: 'learner', displayName: 'A learner with a thoughtfully long display name', avatarUrl: '', createdAt: 0, lastActiveAt: 0, globalStats: { mmr: 1200, rankTier: 'silver', peakMmr: 1200, gamesPlayed: 10, wins: 6, losses: 4, draws: 0, winRate: 60 }, performance: { totalQuestions: 70, correctAnswers: 40, accuracy: 57, averageResponseTime: 3500, longestStreak: 4, perfectGames: 0 }, categoryStats: [], matchHistory: [] };
  if (id === 'get_my_progression') return structuredClone(profile);
  if (id === 'get_progression_catalog') return params.has('previous-catalogue') && fixture.calls.filter(call => call.id === id).length === 1
    ? { ...INITIAL_PROGRESSION_CATALOGUE, enabled: true, startsAt: catalogue.startsAt } : catalogue;
  if (id === 'list_my_achievements') return { items: achievements, total: 30, earnedCount: achievements.filter(item => item.earned).length, nextCursor: null };
  if (id === 'list_own_championship_honors_v1') return { schemaVersion: 1, honors: params.has('championship-honors') ? ['qualifier', 'finalist', 'champion'].map(kind => ({ kind, earnedAtMs: 1791288000000, seasonId: '33333333-3333-4333-8333-333333333333', championshipId: 'prior-event', seasonNumber: 1, seasonName: { en: 'September learning season', uz: 'Sentyabr bilim mavsumi' }, eventTitle: { en: 'English monthly championship', uz: 'Ingliz tili oylik chempionati' } })) : [], nextCursor: null, serverNowMs: Date.now() };
  if (id === 'list_my_rewards') {
    const available = rewards.filter(item => !params.has('later-title') || !item.topicId).map(item => ({ ...item, equipped: Object.values(profile.selections).includes(item.instanceId) }));
    if (!params.has('paged-rewards')) return { items: available, nextCursor: null };
    if (payload.cursor && fixture.rewardPageDelayMs) await new Promise(resolve => setTimeout(resolve, fixture.rewardPageDelayMs));
    if (payload.cursor && fixture.failRewardPage) throw new Error('Page unavailable');
    const after = payload.cursor ? JSON.parse(String(payload.cursor)).after as string : '';
    const remaining = available.sort((a, b) => a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0).filter(item => item.instanceId > after);
    const page = remaining.slice(0, Number(payload.limit) || 50);
    return { items: page, nextCursor: remaining.length > page.length ? JSON.stringify({ owner: ownerId, scope: 'rewards::false', after: page[page.length - 1].instanceId }) : null };
  }
  if (id === 'get_my_topic_progression') return { items: params.has('empty') ? [] : topics, nextCursor: null };
  if (id === 'get_progression_receipt') {
    if (fixture.receiptDelayMs) await new Promise(resolve => setTimeout(resolve, fixture.receiptDelayMs));
    if (fixture.failReceiptReads) throw new Error('Offline');
  }
  if (id === 'get_progression_receipt') return receipt.status === 'pending' || receipt.status === 'unconfirmed' ? { schemaVersion: 1, sourceId, status: receipt.status, reason: receipt.reason, revision: 2, catalogueVersion: catalogue.version } : structuredClone(receipt);
  if (id === 'list_progression_receipts') return { items: [receipt], nextCursor: null };
  if (id === 'ack_progression_celebrations') { receipt.acknowledged = true; profile.unseenCount = 0; return { success: true }; }
  if (id === 'update_progression_profile') {
    if (fixture.failSave) throw new Error('Offline');
    if (payload.expectedRevision !== profile.revision) throw new Error('STALE_REVISION');
    if (payload.selections) { profile.selections = payload.selections as ProgressionSelections; fixture.saved.push(profile.selections); }
    if (payload.preferences) Object.assign(profile.preferences, payload.preferences);
    profile.revision++; return structuredClone(profile);
  }
  if (id === 'get_player_progression') {
    const delay = payload.section === 'achievements' ? fixture.achievementDelayMs : payload.section === 'identity' ? fixture.identityDelayMs : 0;
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (payload.section === 'identity' && params.has('identity-error')) throw new Error('Identity unavailable');
    if (payload.section === 'achievements' && fixture.failAchievementReads) throw new Error('Collection offline');
    const own = payload.userId === ownerId;
    const friend = own || fixture.publicRelation === 'friend';
    const visible = fixture.publicVisible && (friend || profile.preferences.showPublicProgression);
    const allowed = (value: 'private' | 'friends' | 'public') => visible && fixture.publicCollections && (own || value === 'public' || (friend && value === 'friends'));
    const canViewAchievements = allowed(profile.preferences.achievementCollectionVisibility);
    const canViewTopics = allowed(profile.preferences.topicProgressVisibility);
    return { enabled: true, visible, userId: payload.userId, revision: profile.revision, overall: visible ? profile.overall : null, title: visible && (own || params.has('player')) ? rewards.find(item => item.instanceId === profile.selections.titleId) || null : null, frame: visible ? rewards.find(item => item.id === profile.selections.frameId) || null : null, cover: visible ? rewards.find(item => item.id === profile.selections.coverId) || null : null, featured: visible ? achievements.filter(item => item.earned && profile.selections.showcaseIds.includes(item.id)) : [], canViewTopics, canViewAchievements, ...(payload.section === 'topics' && canViewTopics ? { topics } : {}), ...(payload.section === 'achievements' && canViewAchievements ? { achievements } : {}) };
  }
  if (id === 'export_my_progression') return { schemaVersion: 1, exportedAt: new Date().toISOString(), profile, topics, achievements, rewards };
  throw new Error('Unexpected fixture RPC ' + id);
};
nakama.rpc = async <T,>(id: string, payload: unknown = {}) => await rpc(id, payload as Record<string, unknown>) as T;
useAuthStore.setState({ myReferralCode: 'FIXTURE', user: { userId: ownerId, displayName: 'A learner with a thoughtfully long display name', username: 'learner', photoUrl: '', telegramId: 1, profile: { mmr: 1200, gamesPlayed: 10, wins: 6, losses: 4, draws: 0, rankTier: 'silver', peakMmr: 1200 } } });
useCategoryStore.setState({ categories: [{ id: 'long-topic', name: topics[0].name, icon: 'BOOK', parentId: null }] });
if (params.has('friends') || params.has('player') || params.has('profile') || params.has('navigation')) usePlayerFollowStore.getState().setOwner(ownerId);
if (params.has('game')) {
  const lost = params.get('outcome') === 'loss', draw = params.get('outcome') === 'draw';
  const myScore = lost ? 560 : 720, theirScore = lost || draw ? 720 : 560;
  useAuthStore.setState({ refreshProfile: async () => {} });
  useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, autoQueue: true, reducedMotion: !params.has('motion') } });
  useGameStore.setState({ phase: 'ended', matchId: 'fixture-match', connectionState: 'connected', matchMode: 'ranked', matchCategory: 'long-topic',
    players: [{ userId: ownerId, username: 'Learner', mmr: 1200, rankTier: 'silver', score: myScore, connected: true, hasAnswered: false }, { userId: 'opponent', username: 'Learning friend', mmr: 1180, rankTier: 'silver', score: theirScore, connected: true, hasAnswered: false }],
    playAgain: async () => { fixture.autoQueues++; }, matchResult: { winnerId: draw ? null : lost ? 'opponent' : ownerId, isDraw: draw, finalScores: { [ownerId]: myScore, opponent: theirScore }, mmrChanges: {}, playerStats: {}, rematchAvailable: true, rematchExpiresAt: Date.now() + 600000 },
    questionHistory: [{ questionNumber: 1, questionText: 'Choose a word.', options: ['First', 'Second', 'Third', 'Fourth'], correctIndex: 0, myAnswerIndex: 0, myCorrect: true, myTimeMs: 1200 }],
  });
}
useProgressionStore.getState().setOwner(ownerId);
await useProgressionStore.getState().refresh();
await prepareFixtureLanguage(params.get('lang') || 'en');
function FriendsJourney() {
  const [selected, setSelected] = useState<string | null>(null);
  useProgressionSync(ownerId);
  return selected ? <PlayerProfileScreen userId={selected} onBack={() => setSelected(null)} onOpenTopic={() => {}} onOpenSelf={() => {}} /> : <FriendsScreen onBack={() => {}} onOpenPlayer={setSelected} />;
}
export function Fixture() {
  useViewportMetrics();
  const navigation = useAppNavigation();
  const phase = useGameStore(state => state.phase);
  if (params.has('friends')) return <FriendsJourney />;
  if (params.has('settings')) return <SettingsScreen onBack={navigation.back} onOpenProfile={() => {}} onOpenReports={() => {}} />;
  if (navigation.feature === 'profile-edit') return <ProfileEditor onClose={navigation.back} onOpenProgression={navigation.openProgression} />;
  if (params.has('game') && !['idle', 'selecting'].includes(phase)) return <ResultsScreen onOpenRewards={() => navigation.openProgression('rewards')} />;
  if (params.has('player')) return <><PlayerProfileScreen userId="55555555-5555-4555-8555-555555555555" onBack={() => navigation.setActiveTab('people')} onOpenTopic={navigation.openTopic} onOpenSelf={() => navigation.setActiveTab('profile')} /><TabBar activeTab="people" onTabChange={navigation.setActiveTab} onPlayPress={() => navigation.setActiveTab('play')} /></>;
  if (params.has('public')) return <main className="discovery arena progression-page"><PublicProgressionPanel userId="55555555-5555-4555-8555-555555555555" onOpenTopic={() => {}} /></main>;
  if (params.has('result')) return <main className="discovery arena progression-page"><ProgressionReceiptCard matchId="fixture-match" onDetailsOpen={() => fixture.detailsOpened++} /></main>;
  if ((params.has('navigation') || params.has('profile')) && navigation.feature !== 'progression') return <>
    {navigation.activeTab === 'profile' ? <ProfileScreen onBack={() => navigation.setActiveTab('play')} onEditProfile={() => navigation.openFeature('profile-edit')} onOpenSettings={() => navigation.openFeature('settings')} onOpenProgression={navigation.openProgression} onOpenTopics={() => navigation.setActiveTab('topics')} onOpenTopic={navigation.openTopic} onOpenPlayer={navigation.openPlayer} onOpenPlay={() => navigation.setActiveTab('play')} /> : <main data-testid="navigation-destination"><h1>{navigation.selectedTopicId || navigation.activeTab}</h1><button onClick={() => navigation.openProgression()}>Open journey</button><button onClick={() => navigation.openProgression('receipt', sourceId)}>Open receipt</button></main>}<TabBar activeTab={navigation.activeTab} onTabChange={navigation.setActiveTab} onPlayPress={() => navigation.setActiveTab('play')} /><FollowListModal onOpenPlayer={navigation.openPlayer} />
  </>;
  return <><ProgressionScreen section={navigation.progressionSection} sourceId={navigation.progressionSourceId} onBack={navigation.back} onNavigate={navigation.openProgression} onOpenTopic={navigation.openTopic} onPlay={() => navigation.setActiveTab('play')} onOpenTopics={() => navigation.setActiveTab('topics')} />{(params.has('navigation') || params.has('profile')) && <TabBar activeTab={navigation.activeTab} onTabChange={navigation.setActiveTab} onPlayPress={() => navigation.setActiveTab('play')} />}</>;
}
function SoundPreview() {
  useAppAudio();
  const [ready, setReady] = useState(false), [started, setStarted] = useState(false);
  useEffect(() => {
    let current = true;
    void soundManager.init().then(() => { if (current) setReady(true); });
    return () => { current = false; };
  }, []);
  if (started) return <Fixture />;
  return <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, background: '#fff', color: '#292d35', fontFamily: 'Montserrat, sans-serif' }}>
    <div style={{ maxWidth: 380, textAlign: 'center' }}><h1 style={{ fontSize: 26 }}>Result &amp; achievement preview</h1><p style={{ margin: '20px 0', lineHeight: 1.7 }}>Tap to hear the sounds with the reveal.</p>
      <button type="button" disabled={!ready} data-sound="off" className="duel-button duel-button--primary" onClick={() => {
        soundManager.unlock();
        if (params.has('game')) {
          if (params.get('outcome') === 'loss') gameSounds.onDefeat();
          else if (params.get('outcome') === 'draw') gameSounds.onDraw();
          else gameSounds.onVictory();
        }
        setStarted(true);
      }}>{ready ? 'Play preview' : 'Loading sounds…'}</button>
    </div>
  </main>;
}
const content = params.has('sound') ? <SoundPreview /> : <Fixture />;
createRoot(document.getElementById('root')!).render(params.has('once') ? content : <StrictMode>{content}</StrictMode>);
