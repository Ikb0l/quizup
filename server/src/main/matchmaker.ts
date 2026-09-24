import { assertPlayerProvisioningReady } from './auth-telegram';
import { getCategoriesFromDb, getDefaultCategoryKey, getMatchmakingMmrTolerance, getMmrCeiling, getMmrFloor, getPlayableCategoryKeys, isValidCategoryFromDb } from './config';
import { GAME_CONFIG, normalizeCategory } from './constants';
import { clearPlayerGameState, getPlayerGameState, setPlayerGameState } from './friends';
import { rankedResetEpoch } from './ranked-reset';

interface MatchmakerAddEnvelope {
  matchmakerAdd?: {
    query?: string;
    minCount?: number;
    maxCount?: number;
    stringProperties?: { [key: string]: string };
    numericProperties?: { [key: string]: number };
  };
}

export function beforeMatchmakerAdd(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  _nk: nkruntime.Nakama,
  envelope: MatchmakerAddEnvelope
): MatchmakerAddEnvelope {
  if (!ctx.userId) {
    throw { code: 16, message: 'Authentication required' };
  }
  var request = envelope && envelope.matchmakerAdd;
  if (!request) {
    throw { code: 3, message: 'Invalid matchmaking request' };
  }

  assertPlayerProvisioningReady(_nk, ctx.userId);
  var nk = _nk, logger = _logger;
  if (rankedResetEpoch(nk).active) throw new Error('Ranked play is paused for maintenance');
  var properties = request.stringProperties || {};
  var category = normalizeCategory(properties.category || '');
  var categories = getCategoriesFromDb(nk, logger), parent = categories[category];
  if (!parent) throw { code: 3, message: 'Select an active category' };
  var busy = getPlayerGameState(nk, ctx.userId);
  if (busy && ['idle','selecting','ended'].indexOf(busy) === -1) throw new Error('A match is already active');
  var children = Object.keys(categories).filter(function(key) { return categories[key].parentId === parent.id; });
  if (!children.length) children = [category];
  var selected = String(properties.subcategories || properties.subcategory || '').split(',').filter(Boolean).map(normalizeCategory);
  var all = properties.all_in_category === '1' || properties.all_in_category === 'true' || !selected.length;
  if (!all && selected.some(function(key) { return children.indexOf(key) === -1; })) throw new Error('Selected topic is outside this category');
  selected = getPlayableCategoryKeys(nk, logger, all ? children : selected).filter(function(key, index, list) { return list.indexOf(key) === index; }).sort();
  if (!selected.length) throw new Error('Selected topics have insufficient active questions');
  var ratings = nk.storageRead([{ collection: 'player_data', key: 'global_mmr', userId: ctx.userId }]);
  var rating = ratings.length && ratings[0].value ? ratings[0].value.mmr : GAME_CONFIG.STARTING_MMR;
  if (!Number.isFinite(rating)) throw new Error('Current rating is unavailable');
  var range = Number(request.numericProperties?.range);
  if (!Number.isFinite(range)) range = 200;
  range = Math.min(2000, Math.max(100, Math.floor(range)));
  var region = String(properties.region || '');
  if (region && !/^[a-zA-Z0-9_-]{1,40}$/.test(region)) throw new Error('Invalid matchmaking region');
  // A comma-delimited keyword and a regex term match any intersecting topic set,
  // including single, multiple and all-topic selections in either direction.
  var escaped = selected.map(function(key) { return key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); });
  request.query = '+properties.category:' + category + ' +properties.mmr:>=' + Math.max(getMmrFloor(nk, logger), rating-range)
    + ' +properties.mmr:<=' + Math.min(getMmrCeiling(nk, logger), rating+range)
    + ' +properties.topics:/.*,(' + escaped.join('|') + '),.*/ -properties.account_id:' + ctx.userId;
  if (region) request.query += ' +properties.region:' + region;
  request.stringProperties = { category: category, subcategories: selected.join(','), topics: ','+selected.join(',')+',',
    all_in_category: '0', account_id: ctx.userId };
  if (region) request.stringProperties.region = region;
  request.numericProperties = { mmr: rating, range: range };
  request.minCount = 2;
  request.maxCount = 2;
  return envelope;
}

// MATCHMAKER
// ============================================================================

export function onMatchmakerMatched(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  matches: nkruntime.MatchmakerResult[]
): string {
  if (rankedResetEpoch(nk).active) throw new Error('Ranked play is paused for maintenance');
  // matches is an array of MatchmakerResult; each result has a users[] list
  if (!matches || !Array.isArray(matches) || matches.length === 0) {
    logger.warn('onMatchmakerMatched: empty match result');
    throw new Error('Matchmaking could not create a compatible authoritative match');
  }

  var rawUsers: any[] = [];
  var firstResult: any = matches[0] as any;
  if (firstResult && Array.isArray(firstResult.users)) {
    var groupedResults: any[] = matches as unknown as any[];
    for (var r = 0; r < groupedResults.length; r++) {
      var groupUsers = groupedResults[r]?.users;
      if (Array.isArray(groupUsers)) {
        for (var u = 0; u < groupUsers.length; u++) {
          rawUsers.push(groupUsers[u]);
        }
      }
    }
  } else {
    // Fallback for legacy shape where matches is a flat list of users
    rawUsers = matches as unknown as any[];
  }

  if (rawUsers.length < 2) {
    logger.warn('onMatchmakerMatched: need at least 2 users, got ' + rawUsers.length);
    throw new Error('Matchmaking could not create a compatible authoritative match');
  }

  var uniqueMatches: any[] = [];
  var seenUsers: {[key: string]: boolean} = {};
  for (var i = 0; i < rawUsers.length; i++) {
    var match = rawUsers[i] as any;
    var presence = match.presence || match;
    var userId = presence?.userId || presence?.user_id || '';
    if (!userId || seenUsers[userId]) {
      continue;
    }
    seenUsers[userId] = true;
    uniqueMatches.push(match);
  }
  if (uniqueMatches.length < 2) {
    logger.warn('onMatchmakerMatched: duplicate userIds detected, skipping match creation');
    throw new Error('Matchmaking could not create a compatible authoritative match');
  }
  if (uniqueMatches.length > 2) throw new Error('This queue requires exactly two players');

  logger.debug('Creating match for ' + uniqueMatches.length + ' players');

  // Get parent category and multi-subcategory intent from users' string properties
  var parentCategory = '';
  var parentCategories: {[key: string]: boolean} = {};
  var userSelectionByUserId: {[key: string]: { allInCategory: boolean; subcategories: string[] }} = {};
  for (var c = 0; c < uniqueMatches.length; c++) {
    var user = uniqueMatches[c] as any;
    var presenceForSelection = user.presence || user;
    var selectionUserId = presenceForSelection?.userId || presenceForSelection?.user_id || '';
    if (!selectionUserId) continue;
    var props = user.properties || {};
    var stringProps = props.string_properties || props.stringProperties || user.stringProperties || user.string_properties || {};
    var userParent = normalizeCategory(String(stringProps.category || props.category || user.category || ''));

    var serializedSubs = String(stringProps.subcategories || props.subcategories || user.subcategories || '').trim();
    var parsedSubs: string[] = [];
    if (serializedSubs) {
      var rawSubs = serializedSubs.split(',');
      for (var si = 0; si < rawSubs.length; si++) {
        var normalized = normalizeCategory(rawSubs[si] || '');
        if (normalized) parsedSubs.push(normalized);
      }
    }
    var legacySub = normalizeCategory(String(
      stringProps.subcategory || stringProps.subCategory || props.subcategory || props.subCategory || user.subcategory || user.subCategory || ''
    ));
    if (legacySub) parsedSubs.push(legacySub);
    var dedupSubs: {[key: string]: boolean} = {};
    var normalizedSubs: string[] = [];
    for (var ns = 0; ns < parsedSubs.length; ns++) {
      var subKey = parsedSubs[ns];
      if (subKey && !dedupSubs[subKey]) {
        dedupSubs[subKey] = true;
        normalizedSubs.push(subKey);
      }
    }

    var allInRaw = stringProps.all_in_category || stringProps.allInCategory || props.all_in_category || props.allInCategory || user.all_in_category || user.allInCategory;
    var allInCategory = allInRaw === true || allInRaw === '1' || allInRaw === 1 || String(allInRaw || '').toLowerCase() === 'true';
    if (!allInCategory && normalizedSubs.length === 0) {
      // Legacy behavior: no explicit subcategory means "all in parent category".
      allInCategory = true;
    }

    if (userParent) {
      parentCategories[userParent] = true;
      if (!parentCategory) {
        parentCategory = userParent;
      }
    }

    userSelectionByUserId[selectionUserId] = {
      allInCategory: allInCategory,
      subcategories: normalizedSubs,
    };
  }

  var parentKeys = Object.keys(parentCategories);
  if (parentKeys.length !== 1 || !isValidCategoryFromDb(nk, logger, parentCategory)) {
    throw new Error('Matched category intent is no longer valid');
  }

  // Determine match category by overlapping selected subcategory sets.
  var dbCategories = getCategoriesFromDb(nk, logger);
  var matchCategory = parentCategory;
  var subcategoryForValidation: string | null = null;
  var parentObj = dbCategories[parentCategory];
  var parentChildren: string[] = [];
  if (parentObj && parentObj.id) {
    for (var key in dbCategories) {
      var candidate = dbCategories[key];
      if (candidate && candidate.parentId && String(candidate.parentId) === String(parentObj.id)) {
        var childKey = normalizeCategory(String(candidate.categoryKey || key || ''));
        if (childKey) parentChildren.push(childKey);
      }
    }
  }
  if (parentChildren.length === 0) {
    parentChildren = [parentCategory];
  }
  parentChildren = getPlayableCategoryKeys(nk, logger, parentChildren);
  if (parentChildren.length === 0) {
    logger.error('onMatchmakerMatched: no playable categories available for parent=' + parentCategory);
    throw new Error('Matchmaking could not create a compatible authoritative match');
  }
  var parentChildSet: {[key: string]: boolean} = {};
  for (var pc = 0; pc < parentChildren.length; pc++) {
    parentChildSet[parentChildren[pc]] = true;
  }

  var effectiveSelections: string[][] = [];
  var hasAnyExplicitSubSelection = false;
  for (var es = 0; es < uniqueMatches.length; es++) {
    var userForSelection = uniqueMatches[es] as any;
    var userPresence = userForSelection.presence || userForSelection;
    var selectionUserIdForEffective = userPresence?.userId || userPresence?.user_id || '';
    var selection = userSelectionByUserId[selectionUserIdForEffective] || { allInCategory: true, subcategories: [] };
    var validSubs: string[] = [];
    for (var vs = 0; vs < selection.subcategories.length; vs++) {
      var sub = selection.subcategories[vs];
      if (parentChildSet[sub]) validSubs.push(sub);
    }
    if (!selection.allInCategory && validSubs.length !== selection.subcategories.length) throw new Error('Selected topic is no longer playable');
    if (!selection.allInCategory && validSubs.length > 0) {
      hasAnyExplicitSubSelection = true;
      effectiveSelections.push(validSubs);
    } else {
      effectiveSelections.push(parentChildren.slice());
    }
  }

  var overlap = effectiveSelections.length > 0 ? effectiveSelections[0].slice() : parentChildren.slice();
  for (var oi = 1; oi < effectiveSelections.length; oi++) {
    var candidateSet = effectiveSelections[oi];
    var candidateLookup: {[key: string]: boolean} = {};
    for (var ci = 0; ci < candidateSet.length; ci++) {
      candidateLookup[candidateSet[ci]] = true;
    }
    var nextOverlap: string[] = [];
    for (var ov = 0; ov < overlap.length; ov++) {
      if (candidateLookup[overlap[ov]]) nextOverlap.push(overlap[ov]);
    }
    overlap = nextOverlap;
  }

  if (overlap.length === 0) {
    logger.info('onMatchmakerMatched: no overlapping subcategories for parent=' + parentCategory + ', skipping match creation');
    throw new Error('Matchmaking could not create a compatible authoritative match');
  }

  var overlapIndex = Math.floor(Math.random() * overlap.length);
  matchCategory = overlap[overlapIndex] || parentCategory;
  if (hasAnyExplicitSubSelection && matchCategory !== parentCategory) {
    subcategoryForValidation = matchCategory;
  }

  var firstPresence = uniqueMatches[0]?.presence || uniqueMatches[0];
  var secondPresence = uniqueMatches[1]?.presence || uniqueMatches[1];
  var player1Id = firstPresence?.userId || firstPresence?.user_id || '';
  var player2Id = secondPresence?.userId || secondPresence?.user_id || '';
  var matchId = nk.matchCreate('quiz_match', {
    category: matchCategory,
    parentCategory: parentCategory,
    player1: player1Id,
    player2: player2Id,
  });
  logger.info('Match created: ' + matchId + ' for parent=' + parentCategory + ' category=' + matchCategory + ' with ' + uniqueMatches.length + ' players');

  try {
    setPlayerGameState(nk, player1Id, 'matched', matchId);
    setPlayerGameState(nk, player2Id, 'matched', matchId);
  } catch (error) {
    clearPlayerGameState(nk, player1Id, matchId);
    clearPlayerGameState(nk, player2Id, matchId);
    try { nk.matchSignal(matchId, 'discard_unjoined_match'); } catch (_) { /* Idle runtime expires. */ }
    throw error;
  }

  return matchId;
}

// ============================================================================
