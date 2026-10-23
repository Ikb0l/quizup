import { SEASON_COSMETICS, seasonCosmeticDefinition } from '../../server/src/shared/season-cosmetics';
// Local-only deterministic fixture for the production player components. No network account or season mutations.
import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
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
import '../src/styles/competition.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-clarity.css';
import '../src/styles/progression.css';
import '../src/styles/home-lobby.css';
import { SeasonRewardCelebration } from '../src/components/seasons/SeasonRewardCelebration';
import { useSeasonRewardRevealStore } from '../src/stores/seasonRewardRevealStore';
import { useGameStore, type GamePhase } from '../src/stores/gameStore';
import SeasonScreen from '../src/components/SeasonScreen';
import { ChampionshipProfileHonors } from '../src/components/seasons/ChampionshipProfileHonors';
import { SeasonHomeEntry, SeasonProfileEntry } from '../src/components/seasons/SeasonEntry';
import { ProgressionScreen } from '../src/components/progression/ProgressionScreen';
import { useSeasonStore } from '../src/stores/seasonStore';
import { useProgressionStore } from '../src/stores/progressionStore';
import { useAuthStore } from '../src/stores/authStore';
import { useAppNavigation } from '../src/hooks/useAppNavigation';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import nakama from '../src/shared/lib/nakama';
import { createDefaultSeasonRules } from '../../server/src/shared/seasons';
import type { SeasonOverview, SeasonStanding, SeasonReward, SeasonSummary, SeasonOutcome } from '../src/shared/types/seasons';
import type { ChampionshipOverview, ChampionshipCandidate, ChampionshipResult } from '../src/shared/types/championship';
import { createDefaultChampionshipConfig, createDefaultOnlineChampionshipSettings } from '../../server/src/shared/championship';
import type { OwnerSnapshot, RewardItem, ProgressionSelections } from '../src/shared/types/progression';
import { INITIAL_PROGRESSION_CATALOGUE } from '../../server/src/main/progression/catalogue';
const params = new URLSearchParams(location.search);
const ownerId = '11111111-1111-4111-8111-111111111111', id = '22222222-2222-4222-8222-222222222222', oldId = '33333333-3333-4333-8333-333333333333';
const now = Date.now();
const state = (params.get('state') || 'active') as SeasonSummary['state'];
const cancelled = state === 'cancelled' || params.has('cancelled');
const qualified = !params.has('unqualified') && (params.has('qualified') || ['finalized', 'archived'].includes(state));
const rules = createDefaultSeasonRules(now);
rules.startsAtMs = now - 21 * 86400000; rules.endsAtMs = now + 21 * 86400000;
if (state === 'scheduled') { rules.startsAtMs = now + (params.has('delayed') ? -3600000 : 86400000); rules.endsAtMs = now + 43 * 86400000; }
if (['settling', 'finalized', 'archived', 'cancelled'].includes(state)) rules.endsAtMs = now - 86400000;
rules.name = { en: 'The Learning Season', uz: 'Bilim sari mavsum' }; rules.description = { en: 'Learn together. Earn a lasting season record.', uz: 'Birga o‘rganing. Mavsum natijalari saqlanadi.' };
rules.topics = [{ id: '44444444-4444-4444-8444-444444444444', key: 'grammar', label: { en: 'English grammar', uz: 'Ingliz tili grammatikasi' }, revision: 1 }, { id: '55555555-5555-4555-8555-555555555555', key: 'vocabulary', label: { en: 'Vocabulary', uz: 'Lug‘at' }, revision: 1 }];
rules.ranks = [{ id: 'bronze', minimumRating: 0, label: { en: 'Bronze', uz: 'Bronza' }, asset: '/assets/ranks/bronze.svg' }, { id: 'silver', minimumRating: 1000, label: { en: 'Silver', uz: 'Kumush' }, asset: '/assets/ranks/silver.svg' }, { id: 'gold', minimumRating: 1400, label: { en: 'Gold', uz: 'Oltin' }, asset: '/assets/ranks/gold.svg' }, { id: 'platinum', minimumRating: 1700, label: { en: 'Platinum', uz: 'Platina' }, asset: '/assets/ranks/platinum.svg' }];
rules.rewards = [{ id: 'learning_season_title', version: 1, kind: 'title', name: { en: 'Season Scholar', uz: 'Mavsum bilimdoni' }, description: { en: 'Your permanent season title.', uz: 'Doimiy mavsum unvoningiz.' }, asset: null }, { id: 'learning_season_frame', version: 1, kind: 'frame', name: { en: 'Season Laurel', uz: 'Mavsum gulchambari' }, description: { en: 'A lasting frame.', uz: 'Doimiy ramka.' }, asset: '/assets/progression/laurel.svg' }, { id: 'learning_season_cover', version: 1, kind: 'cover', name: { en: 'Season Library', uz: 'Mavsum kutubxonasi' }, description: { en: 'A lasting cover.', uz: 'Doimiy muqova.' }, asset: '/assets/progression/open_library.svg' }];
if (params.has('fantasy')) rules.rewards = SEASON_COSMETICS.filter(item => item.theme === 'nocturne' && ['title','frame','vista'].some(suffix => item.id.endsWith('_' + suffix))).map(seasonCosmeticDefinition);
rules.rewardRules = [{ id: 'participation', family: 'participation', basis: 'participation', rewardId: rules.rewards[0].id, minimumGames: 10, minimumOpponents: 3 }, { id: 'gold', family: 'rank', basis: 'earned_tier', rewardId: rules.rewards[1].id, minimumRating: 1400 }, { id: 'top', family: 'placement', basis: 'placement', rewardId: rules.rewards[2].id, maximumPlace: 10 }];
const standing = (userId: string, place: number | null, rating: number): SeasonStanding => ({ userId, displayName: userId === ownerId ? 'A learner with a thoughtfully long display name' : 'Learning friend ' + userId, avatarUrl: '', place, rating, earnedPeakRating: rating + 60, gamesPlayed: 25, ratedGames: 24, qualifyingGames: 24, distinctOpponents: 7, eligibility: 'eligible', qualified: true, revision: 2 });
const own: SeasonStanding | null = params.has('new') || state === 'scheduled' ? null : { ...standing(ownerId, qualified ? 2 : null, 1420), qualified, qualifyingGames: qualified ? 24 : 15, distinctOpponents: qualified ? 7 : 4, ...(params.has('review') ? { eligibility: 'review' } : {}) };
const summary: SeasonSummary = { id, seasonId: id, seasonNumber: 1, schemaVersion: 1, name: rules.name, state, revision: 2, rulesRevision: 1, presentationRevision: 1, rulesHash: 'fixture', admissionsPaused: params.has('paused'), scheduledStartsAtMs: rules.startsAtMs, actualStartsAtMs: state === 'scheduled' ? null : rules.startsAtMs, endsAtMs: rules.endsAtMs, settlesByMs: rules.endsAtMs + 3600000, timezone: rules.timezone, scope: 'global', topicId: null, participants: 80, qualifiedPlayers: 35, pendingResults: state === 'settling' ? 2 : 0, openCases: 0, delivery: params.has('award-pending') ? 'pending' : 'complete', outcomeRevision: !cancelled && ['finalized', 'archived'].includes(state) ? 1 : 0, cancellationReason: cancelled ? 'The published competition was cancelled after a service interruption.' : null };
const overview: SeasonOverview = { schemaVersion: 1, available: !params.has('unavailable'), serverNowMs: now, seasonId: params.has('empty') || params.has('unavailable') ? null : id, season: params.has('empty') || params.has('unavailable') ? null : summary, rules, rulesRevision: 1, presentationRevision: 1, state: params.has('unavailable') ? 'unavailable' : state, admissionsPaused: summary.admissionsPaused, scheduledStartsAtMs: rules.startsAtMs, actualStartsAtMs: summary.actualStartsAtMs, endsAtMs: rules.endsAtMs, settlesByMs: summary.settlesByMs, qualification: own ? { games: own.qualifyingGames, requiredGames: 20, opponents: own.distinctOpponents, requiredOpponents: 5, qualified: own.qualified, eligibility: own.eligibility, qualifiedAtMs: qualified ? now : null } : null, ownStanding: own, boardSnapshotId: 'fixture-board', boardExpiresAtMs: now + 120000, placePending: params.has('place-pending'), nextGoal: null, delivery: summary.delivery, notices: summary.admissionsPaused ? [{ code: 'admissions_paused', message: { en: 'Season admissions are paused. Started matches continue.', uz: 'Mavsumga qabul to‘xtatildi. Boshlangan o‘yinlar davom etadi.' }, createdAtMs: now }] : [], capabilities: { standings: true, history: true, rewards: true, play: state === 'active' && !summary.admissionsPaused && !params.has('admission-closed') } };
const rewards: SeasonReward[] = rules.rewards.map((definition, index) => ({ instanceId: 'season:' + id + ':' + definition.id + ':v1', seasonId: id, entitlementId: null, definition, rule: rules.rewardRules[index], state: cancelled || params.has('new') || params.has('no-rewards') ? 'locked' : ['finalized', 'archived'].includes(state) ? params.has('award-review') ? 'review' : params.has('award-pending') ? 'pending' : 'granted' : 'locked', receiptId: ['finalized', 'archived'].includes(state) ? '44444444-4444-4444-8444-' + String(index).padStart(12, '0') : null, grantedAtMs: now, acknowledgedAtMs: null, equipped: false }));
const outcome: SeasonOutcome = { seasonId: id, seasonNumber: 1, name: rules.name, revision: 1, rulesHash: 'fixture', publishedAtMs: now, qualifiedField: 35, correctionNotice: params.has('corrected') ? 'A reviewed result changed the final shared places.' : null, ownStanding: own, delivery: summary.delivery };
const profile: OwnerSnapshot = { schemaVersion: 1, enabled: !params.has('xp-off'), collectionEnabled: true, status: 'ready', epochId: 'next-epoch', revision: 2, startedAt: null, overall: { xp: 0, level: 1, levelStartXp: 0, nextLevelXp: 100, xpIntoLevel: 0, xpRemaining: 100, maxLevel: 100 }, selections: { titleId: rewards[0].instanceId, frameId: null, coverId: null, showcaseIds: [] }, preferences: { showPublicProgression: true, topicProgressVisibility: 'private', achievementCollectionVisibility: 'private', celebrationsEnabled: params.has('reveal') && !params.has('no-celebrations'), achievementNotifications: false }, counters: {}, pendingCount: 0, unseenCount: 0, daily: { earned: 0, cap: 3000, secondaryEarned: 0, secondaryCap: 1000, bonusGranted: false, resetsAt: new Date(now + 86400000).toISOString() }, nextMilestone: null, featured: [] };
const inventory: RewardItem[] = rewards.map(item => ({ ...item.definition, id: item.definition.asset?.split('/').at(-1)?.replace('.svg', '') || item.definition.id, instanceId: item.instanceId, owned: true, equipped: item.instanceId === profile.selections.titleId, permanent: true, origin: { type: 'season', seasonId: id, seasonNumber: 1 }, topicId: null, topicName: null, requirement: { en: 'Earned in Season 1. Permanent across seasons.', uz: '1-mavsumda olingan. Mavsumlar davomida saqlanadi.' } }));
const rows = [standing('first', 1, 1500), standing(ownerId, 2, 1420), standing('tied', 2, 1420), ...Array.from({ length: 36 }, (_, index) => standing('player-' + index, index + 4, 1410 - index))];
const championshipConfig = createDefaultChampionshipConfig(now);
if (params.has('online')) {
  const capacity = Number(params.get('capacity') || 128);
  championshipConfig.delivery = 'online'; championshipConfig.capacity = capacity;
  championshipConfig.online = createDefaultOnlineChampionshipSettings(capacity);
  rows.splice(0, rows.length, ...Array.from({ length: 132 }, (_, i) => ({ ...standing(i === 1 ? ownerId : 'online-' + i, i + 1, 1900 - i), championshipOrder: i < capacity ? i + 1 : null, championshipSelection: 'provisional' as const, championshipTier: i >= capacity ? null : i < 8 ? 'top8' as const : i < 32 ? 'top32' as const : 'selected' as const })));
}
championshipConfig.title = { en: 'English monthly championship', uz: 'Ingliz tili oylik chempionati' };
championshipConfig.description = { en: 'One month of learning. One hundred places at the live final.', uz: 'Bir oy davomida o‘rganing. Oflayn finalda yuzta o‘rin.' };
championshipConfig.venue = { en: 'Knowledge Hall', uz: 'Bilimlar zali' };
championshipConfig.address = { en: '12 Learning Street, Tashkent', uz: 'Toshkent, Bilim ko‘chasi, 12-uy' };
championshipConfig.attendanceInstructions = { en: 'Bring your account and arrive 30 minutes early. Staff will confirm your attendance.', uz: 'Hisobingiz bilan 30 daqiqa oldin keling. Xodimlar qatnashganingizni tasdiqlaydi.' };
championshipConfig.rules = { en: 'A supervised individual knowledge final. Follow the organizer’s instructions.', uz: 'Nazorat ostidagi individual bilim finali. Tashkilotchi ko‘rsatmalariga amal qiling.' };
const invitation = (params.get('invitation') || 'none') as ChampionshipCandidate['invitation'];
const honors = invitation === 'checked_in' && params.has('completed') ? (['qualifier', 'finalist', 'champion'] as const).map(kind => ({ kind, earnedAtMs: now, seasonId: id, championshipId: 'event-fixture' })) : ['invited', 'accepted', 'checked_in'].includes(invitation) ? [{ kind: 'qualifier' as const, earnedAtMs: now, seasonId: id, championshipId: 'event-fixture' }] : [];
const championship: ChampionshipOverview = { schemaVersion: 1, seasonId: id, serverNowMs: now, available: !params.has('no-event'), championshipId: 'event-fixture', state: params.has('event-cancelled') ? 'cancelled' : params.has('completed') ? 'completed' : params.has('check-in') ? 'check_in' : invitation !== 'none' ? 'inviting' : 'published', revision: 1, config: params.has('no-event') ? null : championshipConfig, scope: 'topic', topicId: rules.topics[0].id, topics: [rules.topics[0]], cutoff: { capacity: 100, candidateCount: 137, snapshotId: invitation === 'none' ? null : 'championship-snapshot', outcomeRevision: invitation === 'none' ? null : 1, frozenAtMs: invitation === 'none' ? null : now, tiePolicy: championshipConfig.tiePolicy, cutoffRating: 1320, tiedAtCutoff: 3, selection: invitation === 'none' ? 'provisional' : 'frozen', sourceChanged: params.has('source-changed') }, own: invitation === 'none' ? null : { userId: ownerId, displayName: 'A learner with a thoughtfully long display name', avatarUrl: '', qualificationOrder: invitation === 'waitlisted' ? 105 : 24, seasonPlace: 20, rating: 1420, qualifyingGames: 24, distinctOpponents: 7, ratedGames: 24, review: invitation === 'review_pending' ? 'pending' : invitation === 'disqualified' ? 'disqualified' : 'verified', reviewReason: null, invitation, revision: 1, invitedAtMs: now, respondedAtMs: null, checkedInAtMs: invitation === 'checked_in' ? now : null, waitlistPosition: invitation === 'waitlisted' ? 5 : null, honors }, capabilities: { accept: invitation === 'invited' && !params.has('event-cancelled'), decline: ['invited', 'accepted'].includes(invitation) && !params.has('event-cancelled') }, resultsPublishedAtMs: params.has('completed') ? now : null };
if (params.has('online')) {
  championship.cutoff!.capacity = championshipConfig.capacity;
  championship.online = { tournamentId: '66666666-6666-4666-8666-666666666666', status: (params.get('stage') || 'scheduled') as NonNullable<ChampionshipOverview['online']>['status'], tournamentStatus: 'upcoming', entrants: 100, minimumEntrants: 16, reason: null };
  championshipConfig.venue = { en: '', uz: '' }; championshipConfig.address = { en: '', uz: '' };
  championshipConfig.description = { en: 'Compete in the online monthly final.', uz: 'Oylik onlayn finalda bellashing.' };
  championshipConfig.attendanceInstructions = { en: 'Open the tournament before the scheduled start.', uz: 'Turnirni belgilangan vaqtdan oldin oching.' };
}
const eventResults: ChampionshipResult[] = Array.from({ length: 33 }, (_, index) => ({ userId: index === 0 ? ownerId : 'event-player-' + index, displayName: index === 0 ? 'A learner with a thoughtfully long display name' : 'Finalist ' + (index + 1), avatarUrl: '', place: index + 1, note: null, honors: index === 0 ? honors : [] }));
const acknowledged = new Set<string>();
const fixture = { ackFail: false,
  phase: (phase: GamePhase) => useGameStore.setState({ phase }),
  refreshReveals: () => useSeasonRewardRevealStore.getState().refresh(),
  revoke: () => { rewards.forEach(item => { item.state = 'revoked'; }); inventory.forEach(item => { item.owned = false; }); return useSeasonRewardRevealStore.getState().refresh(); },
  celebrations: (enabled: boolean) => { profile.preferences.celebrationsEnabled = enabled; useProgressionStore.setState({ snapshot: structuredClone(profile) }); }, overview, rewards, profile, inventory, outcome, championship, eventResults, responseFail: false, responseConflict: false, eventFail: params.has('event-error'), calls: [] as { id: string; payload: Record<string, unknown> }[], fail: params.has('error'), delay: 0, expired: false, saved: [] as ProgressionSelections[], plays: [] as (string | undefined)[], opened: [] as string[], boardSnapshot: 'fixture-board',
  forgetCollectionPage: () => { useProgressionStore.setState({ rewards: [], publicPlayers: {}, publicRevision: useProgressionStore.getState().publicRevision + 1 }); },
  rolloverProgression: () => { profile.epochId = 'after-another-epoch'; profile.revision++; return useProgressionStore.getState().refresh(); }, refresh: () => useSeasonStore.getState().fetchOverview(), logout: () => { useAuthStore.setState({ user: null }); },
};
Object.assign(window, { seasonFixture: fixture });
nakama.rpc = async <T,>(rpc: string, payload: unknown = {}) => {
  const query = payload as Record<string, unknown>; fixture.calls.push({ id: rpc, payload: query });
  if (fixture.delay) await new Promise(resolve => setTimeout(resolve, fixture.delay));
  if (fixture.eventFail && rpc.includes('championship')) throw new Error('Championship fixture unavailable');
  if (fixture.fail) throw new Error('Fixture connection unavailable');
  if (rpc === 'get_season_outcome_v2' && cancelled) throw new Error('Cancelled seasons have no final outcome');
  const historical = query.seasonId === oldId, requestedId = (query.seasonId || id) as string;
  if (rpc === 'ack_season_receipt_v2' && fixture.ackFail) throw new Error('Offline ack');
  const value = rpc === 'list_unseen_season_rewards_v1' ? { schemaVersion: 1, serverNowMs: now, hasMore: false, items: rewards.filter(item => item.state === 'granted' && !acknowledged.has(item.receiptId!)).map(item => ({ ...item, seasonNumber: 1 })) }
    : rpc === 'ack_season_receipt_v2' ? (() => { acknowledged.add(String(query.receiptId)); return { acknowledged: true, receiptId: query.receiptId }; })()
    : rpc === 'list_own_championship_honors_v1' ? { schemaVersion: 1, honors: params.has('no-honors') ? [] : honors.map(honor => ({ ...honor, seasonId: oldId, seasonNumber: 0, seasonName: { en: 'The Previous Season', uz: 'Avvalgi mavsum' }, eventTitle: championshipConfig.title })), nextCursor: null, serverNowMs: now }
    : rpc === 'get_season_championship_v1' ? { ...championship, seasonId: requestedId }
    : rpc === 'respond_season_championship_v1' ? (() => {
      if (fixture.responseConflict) throw new Error('CHAMPIONSHIP_REVISION_CONFLICT');
      if (fixture.responseFail) throw new Error('Fixture ambiguous response timeout');
      if (championship.own) { championship.own.invitation = query.response === 'accept' ? 'accepted' : 'declined'; championship.own.revision++; championship.capabilities.accept = false; championship.capabilities.decline = query.response === 'accept'; }
      return { ...championship, seasonId: requestedId };
    })()
    : rpc === 'list_season_championship_results_v1' ? { schemaVersion: 1, seasonId: requestedId, championshipId: 'event-fixture', revision: championship.revision, results: query.cursor ? eventResults.slice(30) : eventResults.slice(0, 30), nextCursor: query.cursor ? null : 'results-next', serverNowMs: now }
    : rpc === 'get_season_overview_v2' ? { ...overview, ...(historical ? { seasonId: oldId, season: { ...summary, id: oldId, seasonId: oldId, seasonNumber: 0, name: { en: 'The Previous Season', uz: 'Avvalgi mavsum' }, state: 'archived' }, state: 'archived' } : {}) }
    : rpc === 'get_season_rules_v2' ? { schemaVersion: 1, seasonId: requestedId, rulesRevision: 1, rulesHash: 'fixture', rules }
      : rpc === 'list_season_standings_v2' ? { schemaVersion: 1, seasonId: requestedId, snapshotId: fixture.boardSnapshot, evidenceRevision: 2, createdAtMs: now, expiresAtMs: now + 120000, serverNowMs: now, total: params.has('empty-board') ? 0 : rows.length, rows: fixture.expired || params.has('empty-board') ? [] : query.view === 'nearby' ? rows.slice(0, 4) : query.cursor ? rows.slice(30) : rows.slice(0, 30), ownStanding: own, nextCursor: query.cursor || query.view === 'nearby' || params.has('empty-board') ? null : 'fixture-next', refreshRequired: fixture.expired && !!query.cursor, final: !cancelled && ['finalized', 'archived'].includes(state) }
        : rpc === 'list_season_rewards_v2' ? { schemaVersion: 1, seasonId: requestedId, serverNowMs: now, rewards }
          : rpc === 'get_season_outcome_v2' ? { ...outcome, seasonId: requestedId }
            : rpc === 'list_my_season_results_v2' ? { schemaVersion: 1, results: [{ ...outcome, seasonId: oldId, seasonNumber: 0, name: { en: 'The Previous Season', uz: 'Avvalgi mavsum' } }], nextCursor: null, serverNowMs: now }
              : rpc === 'get_my_progression' ? profile : rpc === 'get_progression_catalog' ? INITIAL_PROGRESSION_CATALOGUE
                : rpc === 'list_my_rewards' ? { items: inventory, nextCursor: null }
                  : rpc === 'list_my_achievements' ? { items: [], nextCursor: null }
                    : rpc === 'get_player_progression' ? { enabled: true, visible: true, userId: ownerId, revision: profile.revision, overall: profile.enabled ? profile.overall : null, title: inventory.find(item => item.instanceId === profile.selections.titleId) || null, frame: inventory.find(item => item.instanceId === profile.selections.frameId) || null, cover: inventory.find(item => item.instanceId === profile.selections.coverId) || null, featured: [], canViewAchievements: false, canViewTopics: false }
                      : rpc === 'update_progression_profile' ? (() => { profile.selections = query.selections as ProgressionSelections; profile.revision++; fixture.saved.push(structuredClone(profile.selections)); return profile; })() : {};
  return structuredClone(value) as T;
};
useAuthStore.persist.setOptions({ name: 'season-fixture-auth' });
useAuthStore.setState({ user: { userId: ownerId, displayName: 'A learner with a thoughtfully long display name', username: 'learner', telegramId: 1 } });
useSeasonStore.getState().setOwner(ownerId); useProgressionStore.getState().setOwner(ownerId);
if (params.has('reveal')) { useProgressionStore.setState({ snapshot: structuredClone(profile) }); if (params.has('in-game')) useGameStore.setState({ phase: 'question' }); }
await prepareFixtureLanguage(params.get('lang') || 'en');
export function Fixture() {
  useViewportMetrics(); const navigation = useAppNavigation();
  if (params.get('screen') === 'honors' && !navigation.feature) return <main className="discovery arena content-scrollable reference-paper"><div className="discovery-wrap"><ChampionshipProfileHonors /><SeasonProfileEntry /></div></main>;
  if (navigation.feature === 'progression') return <ProgressionScreen section={navigation.progressionSection} onBack={navigation.back} onNavigate={navigation.openProgression} onOpenTopic={() => {}} onPlay={() => {}} />;
  if (!navigation.feature && navigation.activeTab === 'play') return <main className="discovery arena content-scrollable"><div className="discovery-wrap"><SeasonHomeEntry onOpen={() => navigation.openFeature('season')} /><SeasonProfileEntry /></div></main>;
  return <SeasonScreen onBack={navigation.back} onOpenPlayer={id => fixture.opened.push(id)} onOpenTournament={id => fixture.opened.push(id)} onOpenRankings={() => {}} onOpenPlay={key => fixture.plays.push(key)} onOpenCollection={() => navigation.openProgression('rewards')} onOpenJourney={() => navigation.openProgression('journey')} />;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Fixture />{params.has('reveal') && <SeasonRewardCelebration />}</StrictMode>);
