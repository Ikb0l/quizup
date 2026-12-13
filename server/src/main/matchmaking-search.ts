import { assertRankedConduct } from './ranked-conduct';
import { assertRankedEligibility } from './ranked-eligibility';
import { assertPlayerProvisioningReady } from './auth-telegram';
import { getCategoriesFromDb, getPlayableCategoryKeys, getMmrFloor, getMmrCeiling, getCompetitionAdmissionsEnabled } from './config';
import { rankedResetEpoch } from './ranked-reset';
import { RatingMode, resolveCategoryRatingPolicy } from './rating-policy';
import { GAME_CONFIG } from './constants';
import { savedChallengeOwnerId } from './saved-challenge-ownership';

export const SEARCH_LEASE_MS = 75000;
export function assertMatchmakingAdmissions(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  if (!getCompetitionAdmissionsEnabled(nk)) {
    throw new Error('New competitive games are temporarily paused. Please try again shortly.');
  }
}
export interface SearchIntent {
  id: string; parent: string; topics: string[]; mode: RatingMode;
  policies: {[key: string]: string}; startedAt: number; expiresAt: number;
  sessionId: string | null; ticketGeneration: number; allocationId?: string; ticketAdds?: number[];
}
export function searchRange(startedAt: number, now = Date.now()): number {
  var elapsed = Math.max(0, now - startedAt);
  return elapsed < 15000 ? 100 : elapsed < 30000 ? 150 : 200;
}
export function readSearchOwner(nk: nkruntime.Nakama, userId: string): nkruntime.StorageObject | undefined {
  return nk.storageRead([{ collection: 'player_state', key: 'game_state', userId: userId }])[0];
}
export function ownerWrite(userId: string, record: nkruntime.StorageObject | undefined, value: any): nkruntime.StorageWriteRequest {
  return { collection: 'player_state', key: 'game_state', userId: userId,
    version: record?.version || '*', permissionRead: 0, permissionWrite: 0, value: value };
}
// A cancelled HTTP begin can still reach the server after its cancellation.
// Keep a bounded per-account ledger, separate from game_state so solo starts and
// match completion cannot erase it. Both RPCs CAS this row with the owner change.
const SEARCH_CANCELLATIONS_KEY = 'search_cancellations';
const SEARCH_CANCELLATION_TTL_MS = 10 * 60 * 1000;
function readSearchControl(nk: nkruntime.Nakama, userId: string) {
  var records = nk.storageRead([
    { collection: 'player_state', key: 'game_state', userId: userId },
    { collection: 'player_state', key: SEARCH_CANCELLATIONS_KEY, userId: userId },
  ]);
  return { owner: records.find(function(r) { return r.key === 'game_state'; }),
    cancellations: records.find(function(r) { return r.key === SEARCH_CANCELLATIONS_KEY; }) };
}
function recentCancellations(record: nkruntime.StorageObject | undefined): Array<{ id: string; expiresAt: number }> {
  var items = record?.value?.items;
  return Array.isArray(items) ? items.filter(function(item) { return item.expiresAt > Date.now(); }) : [];
}
function cancellationWrite(userId: string, record: nkruntime.StorageObject | undefined,
  items: Array<{ id: string; expiresAt: number }>): nkruntime.StorageWriteRequest {
  return { collection: 'player_state', key: SEARCH_CANCELLATIONS_KEY, userId: userId,
    version: record?.version || '*', permissionRead: 0, permissionWrite: 0, value: { items: items } };
}
function assertSearchUser(ctx: nkruntime.Context, nk: nkruntime.Nakama): void {
  if (!ctx.userId) throw { code: 16, message: 'Authentication required' };
  assertPlayerProvisioningReady(nk, ctx.userId);
  if (rankedResetEpoch(nk).active) throw new Error('Ranked play is paused for maintenance');
}
export function buildSearchSelection(nk: nkruntime.Nakama, logger: nkruntime.Logger, input: any): {
  parent: string; topics: string[]; mode: RatingMode; policies: {[key: string]: string};
} {
  var categories = getCategoriesFromDb(nk, logger, true), parentKey = String(input.category || '');
  var parent = categories[parentKey];
  if (!parent) throw new Error('Select an active category');
  var children = Object.keys(categories).filter(function(key) { return categories[key].parentId === parent.id; });
  if (!children.length) children = [parentKey];
  var selected: string[] = Array.isArray(input.subcategories) ? input.subcategories : [];
  if (selected.some(function(key) { return typeof key !== 'string' || children.indexOf(key) < 0; })) {
    throw new Error('Selected topic is outside this category');
  }
  var explicit = input.allInCategory !== true && selected.length > 0;
  if (!explicit) selected = children;
  var requested = selected.filter(function(key, i, list) { return list.indexOf(key) === i; });
  selected = getPlayableCategoryKeys(nk, logger, selected).filter(function(key, i, list) { return list.indexOf(key) === i; }).sort();
  if (!selected.length || (explicit && requested.length !== selected.length)) throw new Error('Selected topics have insufficient active questions');
  var policies: {[key: string]: string} = {}, modes: RatingMode[] = [];
  selected.forEach(function(key) {
    var resolved = resolveCategoryRatingPolicy(categories, key);
    policies[key] = resolved.version;
    if (modes.indexOf(resolved.mode) < 0) modes.push(resolved.mode);
  });
  var mode: RatingMode = input.ratingMode || (modes.length === 1 ? modes[0] : '');
  if (['learning', 'topic', 'global'].indexOf(mode) < 0) throw new Error('Choose one rating mode for this search');
  // An explicit scope is allowed to select that advertised subset of All topics.
  if (input.ratingMode && !explicit) selected = selected.filter(function(key) { return resolveCategoryRatingPolicy(categories, key).mode === mode; });
  if (!selected.length || selected.some(function(key) { return resolveCategoryRatingPolicy(categories, key).mode !== mode; })) {
    throw new Error('Selected topics do not share the chosen rating mode');
  }
  var selectedPolicies: {[key: string]: string} = {};
  selected.forEach(function(key) { selectedPolicies[key] = policies[key]; });
  return { parent: parentKey, topics: selected, mode: mode, policies: selectedPolicies };
}

export function rpcBeginMatchmaking(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  assertSearchUser(ctx, nk);
  assertMatchmakingAdmissions(nk, logger);
  var input = JSON.parse(payload || '{}'), id = String(input.searchId || '');
  if (!/^[a-zA-Z0-9_-]{12,100}$/.test(id)) throw new Error('Invalid search identity');
  var selection = buildSearchSelection(nk, logger, input), now = Date.now();
  if (selection.mode !== 'learning') assertRankedEligibility(nk, logger, [ctx.userId]);
  assertRankedConduct(nk, ctx.userId, selection.mode);
  for (var attempt = 0; attempt < 4; attempt++) {
    var control = readSearchControl(nk, ctx.userId), record = control.owner, old = record?.value;
    var cancellations = recentCancellations(control.cancellations);
    if (cancellations.some(function(item) { return item.id === id; })) throw new Error('This search was cancelled. Start a new search.');
    if (old?.matchId && !savedChallengeOwnerId(old) && old.phase !== 'idle' && nk.matchGet(old.matchId)) {
      return JSON.stringify({ matchId: old.matchId, searchId: old.startupOperationId || null });
    }
    if (old?.phase === 'allocating' && old.search?.expiresAt > now) throw new Error('Match allocation is in progress; retry shortly');
    if (old?.search?.id === id && old.phase === 'searching' && old.search.expiresAt > now) {
      if (old.search.parent !== selection.parent || old.search.mode !== selection.mode
        || JSON.stringify(old.search.topics) !== JSON.stringify(selection.topics)) throw new Error('Search identity cannot change topics');
      return JSON.stringify({ searchId: id, mode: old.search.mode, topics: old.search.topics, startedAt: old.search.startedAt });
    }
    var recoveringDisconnectedSearch = false;
    if (old?.phase === 'searching' && old.search?.expiresAt > now && old.search.id !== input.replacesSearchId) {
      // Notification presences include hidden/invisible sessions. Nakama removes
      // their native tickets before untracking the connection, so an absent
      // owning session cannot still match. The owner CAS below protects races
      // with allocation and a concurrent replacement from another device.
      recoveringDisconnectedSearch = old.search.sessionId
        ? !nk.streamUserList({ mode: 0, subject: ctx.userId }, true, true).some(function(presence) {
          return presence.sessionId === old.search.sessionId;
        })
        : now - Number(old.updatedAt || old.search.startedAt) >= 10000;
      if (!recoveringDisconnectedSearch) {
        throw new Error('A search is already active in another session; cancel it there or wait for it to expire');
      }
    }
    // Rate-limit new intent creation in the same CAS as ownership. Unlike the
    // generic limiter this cannot be bypassed with concurrent writes or errors.
    var recent: number[] = (Array.isArray(old?.searchStarts) ? old.searchStarts : []).filter(function(at: number) { return at > now - 10000; });
    if (recent.length >= 3) throw new Error('Please wait a few seconds before starting another search');
    recent.push(now);
    var continuing = (old?.search?.id === input.replacesSearchId || recoveringDisconnectedSearch) && old?.phase === 'searching'
      && old.search.parent === selection.parent && old.search.mode === selection.mode
      && JSON.stringify(old.search.topics) === JSON.stringify(selection.topics);
    var search: SearchIntent = { id: id, ...selection, startedAt: continuing ? old.search.startedAt : now, expiresAt: now + SEARCH_LEASE_MS,
      sessionId: null, ticketGeneration: 0 };
    try {
      nk.storageWrite([ownerWrite(ctx.userId, record, { phase: 'searching', matchId: null, search: search,
        searchStarts: recent, updatedAt: now }), cancellationWrite(ctx.userId, control.cancellations, cancellations)]);
      return JSON.stringify({ searchId: id, mode: search.mode, topics: search.topics, startedAt: search.startedAt });
    } catch (error) { if (attempt === 3) throw error; }
  }
  throw new Error('Could not start matchmaking');
}

export function rpcCancelMatchmaking(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var id = String(JSON.parse(payload || '{}').searchId || '');
  if (!/^[a-zA-Z0-9_-]{12,100}$/.test(id)) throw new Error('Valid search identity required');
  for (var attempt = 0; attempt < 4; attempt++) {
    var control = readSearchControl(nk, ctx.userId), record = control.owner, value = record?.value;
    if (value?.matchId && value.startupOperationId === id && value.phase !== 'idle' && nk.matchGet(value.matchId)) {
      return JSON.stringify({ cancelled: false, matchId: value.matchId });
    }
    var ownsSearch = value?.search?.id === id && value.phase !== 'idle';
    // A matched hook owns both users while allocating. Do not report a false
    // cancellation or clear one participant out of its atomic reservation.
    if (ownsSearch && value.phase === 'allocating' && value.search.expiresAt > Date.now()) {
      return JSON.stringify({ cancelled: false, pending: true });
    }
    var cancellations = recentCancellations(control.cancellations);
    if (!cancellations.some(function(item) { return item.id === id; })) {
      // Never evict a live receipt to acknowledge another cancellation falsely.
      if (cancellations.length >= 512) throw new Error('Too many search changes. Please try again shortly.');
      cancellations.push({ id: id, expiresAt: Date.now() + SEARCH_CANCELLATION_TTL_MS });
    }
    try {
      var writes = [cancellationWrite(ctx.userId, control.cancellations, cancellations)];
      if (ownsSearch) writes.push(ownerWrite(ctx.userId, record, { phase: 'idle', matchId: null,
        searchStarts: value.searchStarts || [], updatedAt: Date.now() }));
      nk.storageWrite(writes);
      return JSON.stringify({ cancelled: true });
    } catch (error) { if (attempt === 3) throw error; }
  }
  throw new Error('Cancellation could not be confirmed');
}

export function rpcGetMatchmakingStatus(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload?: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var challengeId = JSON.parse(payload || '{}')?.challengeId;
  if (challengeId !== undefined) {
    // A sender can miss the one-time acceptance event while reloading. Only
    // recover this invitation, even if another game now owns the account.
    if (typeof challengeId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(challengeId)) {
      throw new Error('Invalid challenge identity');
    }
    var rows = nk.sqlQuery(`SELECT status, runtime_match_id FROM pending_challenges
      WHERE id=$1 AND challenger_id=$2 AND (status='accepted' OR (status='pending' AND expires_at>NOW()))`,
    [challengeId, ctx.userId]);
    var challenge = Array.isArray(rows) ? rows[0] : null;
    if (challenge?.status === 'pending') return JSON.stringify({ challengeId, phase: 'pending' });
    if (challenge?.status === 'accepted' && challenge.runtime_match_id) {
      var owner = readSearchOwner(nk, ctx.userId)?.value;
      if (owner?.matchId === challenge.runtime_match_id && owner.phase !== 'idle' && nk.matchGet(owner.matchId)) {
        return JSON.stringify({ challengeId, phase: 'matched', matchId: owner.matchId });
      }
    }
    return JSON.stringify({ challengeId, phase: 'idle' });
  }
  var state = readSearchOwner(nk, ctx.userId)?.value;
  if (state?.matchId && !savedChallengeOwnerId(state) && state.phase !== 'idle' && nk.matchGet(state.matchId)) return JSON.stringify({ phase: state.phase, matchId: state.matchId });
  if (state?.search?.expiresAt > Date.now()) return JSON.stringify({ phase: state.phase, searchId: state.search.id,
    startedAt: state.search.startedAt, category: state.search.parent, topics: state.search.topics, ratingMode: state.search.mode });
  return JSON.stringify({ phase: 'idle' });
}

export function readMatchmakingRatings(nk: nkruntime.Nakama, logger: nkruntime.Logger, userIds: string[]): {[id: string]: any} {
  var requests: nkruntime.StorageReadRequest[] = [];
  userIds.forEach(function(userId) { ['global_mmr', 'category_mmr'].forEach(function(key) {
    requests.push({ collection: 'player_data', key: key, userId: userId });
  }); });
  var rows = nk.storageRead(requests), ratings: {[id: string]: any} = {};
  var floor = getMmrFloor(nk, logger), ceiling = getMmrCeiling(nk, logger);
  function rating(record: any): number {
    var value = record ? record.mmr : GAME_CONFIG.STARTING_MMR;
    if (!Number.isSafeInteger(value) || value < floor || value > ceiling) throw new Error('Current rating is unavailable');
    return value;
  }
  userIds.forEach(function(userId) {
    var global = rows.find(function(row) { return row.userId === userId && row.key === 'global_mmr'; });
    var topics = rows.find(function(row) { return row.userId === userId && row.key === 'category_mmr'; });
    if (!global?.value) throw new Error('Current global rating is unavailable');
    var topicValues = topics?.value || {};
    ratings[userId] = { global: rating(global.value), globalVersion: global.version || '', topicVersion: topics?.version || '',
      topics: topicValues, rating: function(key: string) { return rating(topicValues[key]); },
      established: function(key: string) { return !!topicValues[key] && Number(topicValues[key].gamesPlayed) >= 5; } };
  });
  return ratings;
}

export function compatibleSearchTopics(a: SearchIntent, b: SearchIntent, ra: any, rb: any, now = Date.now()): string[] {
  if (a.parent !== b.parent || a.mode !== b.mode) return [];
  var limit = Math.min(searchRange(a.startedAt, now), searchRange(b.startedAt, now));
  if (a.mode === 'global' && Math.abs(ra.global - rb.global) > limit) return [];
  return a.topics.filter(function(key) {
    if (b.topics.indexOf(key) < 0 || a.policies[key] !== b.policies[key]) return false;
    if (a.mode === 'learning') return true;
    if (a.mode === 'global' && !(ra.established(key) && rb.established(key))) return true;
    return Math.abs(ra.rating(key) - rb.rating(key)) <= limit;
  });
}
