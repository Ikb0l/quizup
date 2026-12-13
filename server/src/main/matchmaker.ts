import { assertRankedConduct } from './ranked-conduct';
import { assertRankedEligibility } from './ranked-eligibility';
import { augmentOpponentPreference } from './opponent-preference';
import { assertPlayerProvisioningReady } from './auth-telegram';
import { getCategoriesFromDb, getPlayableCategoryKeys, getQuestionsPerMatch } from './config';
import { rankedResetEpoch } from './ranked-reset';
import { resolveCategoryRatingPolicy, resolveMatchRatingPolicyFromCategories } from './rating-policy';
import { SearchIntent, SEARCH_LEASE_MS, searchRange, readSearchOwner, ownerWrite, readMatchmakingRatings, compatibleSearchTopics, assertMatchmakingAdmissions } from './matchmaking-search';

interface MatchmakerAddEnvelope {
  matchmakerAdd?: { query?: string; minCount?: number; maxCount?: number;
    stringProperties?: {[key: string]: string}; numericProperties?: {[key: string]: number}; };
}

// Nakama 3.21 query_string supports flat MUST/SHOULD terms, not Boolean
// grouping. Encode each leaf and opponent's own window in a keyword and match
// exact decimal intervals inside one mandatory regexp term. No coarse buckets.
export function numericRangePattern(min: number, max: number): string {
  min = Math.max(0, Math.ceil(min)); max = Math.floor(max);
  if (min > max) throw new Error('Invalid rating interval');
  var alternatives: string[] = [];
  function cover(prefix: string, remaining: number): void {
    var start = Number(prefix || 0) * Math.pow(10, remaining), end = start + Math.pow(10, remaining) - 1;
    if (end < min || start > max) return;
    if (start >= min && end <= max) {
      alternatives.push(prefix + (remaining ? '[0-9]{' + remaining + '}' : ''));
      return;
    }
    for (var digit = 0; digit < 10; digit++) cover(prefix + digit, remaining - 1);
  }
  for (var length = String(min).length; length <= String(max).length; length++) {
    for (var first = length === 1 ? 0 : 1; first < 10; first++) cover(String(first), length - 1);
  }
  return '(' + alternatives.join('|') + ')';
}
function ratingWindows(rating: number, range: number, suffix: string): string {
  return '(' + [100, 150, 200].map(function(other) {
    var width = Math.min(range, other);
    return 'r' + numericRangePattern(rating - width, rating + width) + suffix + 'w' + other;
  }).join('|') + ')';
}

export function beforeMatchmakerAdd(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, envelope: MatchmakerAddEnvelope): MatchmakerAddEnvelope {
  if (!ctx.userId) throw { code: 16, message: 'Authentication required' };
  var request = envelope && envelope.matchmakerAdd;
  if (!request) throw new Error('Invalid matchmaking request');
  assertPlayerProvisioningReady(nk, ctx.userId);
  assertMatchmakingAdmissions(nk, logger);
  if (rankedResetEpoch(nk).active) throw new Error('Ranked play is paused for maintenance');
  var supplied = request.stringProperties || {}, suppliedNumbers = request.numericProperties || {};
  if (supplied.search_protocol !== '2') throw new Error('Please refresh the app before finding a match');
  var record = readSearchOwner(nk, ctx.userId), value = record?.value, search = value?.search as SearchIntent;
  var now = Date.now(), generation = Number(suppliedNumbers.search_generation);
  if (!search || value.phase !== 'searching' || search.id !== supplied.search_id || search.expiresAt <= now) {
    throw new Error('This search is no longer active');
  }
  assertRankedConduct(nk, ctx.userId, search.mode);
  if (search.mode !== 'learning') assertRankedEligibility(nk, logger, [ctx.userId]);
  if (!ctx.sessionId || (search.sessionId && search.sessionId !== ctx.sessionId)) throw new Error('This search belongs to another session');
  if (!Number.isSafeInteger(generation) || generation <= search.ticketGeneration || generation > 1000000000) throw new Error('Stale matchmaking ticket');
  var additions = (search.ticketAdds || []).filter(function(at) { return at > now - 10000; });
  if (additions.length >= 3) throw new Error('Please wait before renewing this search');
  additions.push(now);
  var categories = getCategoriesFromDb(nk, logger, true), keys = Object.keys(categories).sort();
  if (getPlayableCategoryKeys(nk, logger, search.topics).length !== search.topics.length) throw new Error('A selected topic is no longer playable');
  search.topics.forEach(function(key) {
    var policy = resolveCategoryRatingPolicy(categories, key);
    if (policy.mode !== search.mode || policy.version !== search.policies[key]) throw new Error('Topic rules changed; start a new search');
  });
  var catalog = nk.sha256Hash(JSON.stringify(keys.map(function(key) {
    var category = categories[key];
    return [key, category.ratingPolicy, category.ratingPolicyVersion, category.parentId];
  }))).replace(/[^a-zA-Z0-9]/g, '');
  var parentHash = nk.sha256Hash(search.parent).replace(/[^a-zA-Z0-9]/g, '');
  var ratings = readMatchmakingRatings(nk, logger, [ctx.userId])[ctx.userId], range = searchRange(search.startedAt, now);
  var topicValues: string[] = [];
  var topics = search.topics.map(function(key) {
    var index = keys.indexOf(key), topicRating = ratings.rating(key), known = ratings.established(key);
    topicValues.push('|t' + index + 'r' + topicRating + 'e' + (known ? 1 : 0) + 'w' + range + '|');
    if (search.mode === 'learning' || (search.mode === 'global' && !known)) return 't' + index + 'r[0-9]+e[01]w(100|150|200)';
    if (search.mode === 'topic') return 't' + index + ratingWindows(topicRating, range, 'e[01]');
    return 't' + index + '(r[0-9]+e0w(100|150|200)|' + ratingWindows(topicRating, range, 'e1') + ')';
  });
  var strings: {[key: string]: string} = { category: search.parent, scope: search.mode, catalog: catalog, parent_hash: parentHash,
    account_id: ctx.userId, search_id: search.id, search_protocol: '2', subcategories: search.topics.join(','),
    all_in_category: '0', topics: topicValues.join(''), global_band: 'r' + ratings.global + 'w' + range };
  var numbers: {[key: string]: number} = { mmr: ratings.global, range: range, search_generation: generation };
  var query = '+properties.catalog:' + catalog + ' +properties.parent_hash:' + parentHash
    + ' +properties.scope:' + search.mode + ' -properties.account_id:' + ctx.userId
    + ' +properties.topics:/.*[|](' + topics.join('|') + ')[|].*/';
  if (search.mode === 'global') query += ' +properties.global_band:/' + ratingWindows(ratings.global, range, '') + '/';
  // Optional proximity scoring only ranks already-valid candidates. Native
  // creation time breaks equal scores; hard compatibility never depends on it.
  var preference = '';
  if (search.mode === 'global') preference = ' properties.global_band:/' + ratingWindows(ratings.global, 25, '') + '/^3';
  else if (search.mode === 'topic') {
    var closeTopics = search.topics.map(function(key) {
      return 't' + keys.indexOf(key) + ratingWindows(ratings.rating(key), 25, 'e[01]');
    });
    preference = ' properties.topics:/.*[|](' + closeTopics.join('|') + ')[|].*/^3';
  }
  if (query.length + preference.length <= 60000) query += preference;
  var variety = augmentOpponentPreference(nk, logger, { userId: ctx.userId, mode: search.mode,
    globalMmr: ratings.global, topics: search.topics.map(function(key) {
      return { index: keys.indexOf(key), mmr: ratings.rating(key) };
    }), query: query, stringProperties: strings, numericProperties: numbers,
    rangePattern: numericRangePattern, now: now });
  query = variety.query;
  strings = variety.stringProperties;
  // Matched notifications contain both users' properties, so keep comfortably
  // below the realtime message limit and reject oversized selections explicitly.
  if (query.length > 60000 || JSON.stringify([strings, numbers]).length > 12000) throw new Error('Select fewer topics for this search');
  nk.storageWrite([ownerWrite(ctx.userId, record, { ...value, search: { ...search,
    sessionId: ctx.sessionId, ticketGeneration: generation, ticketAdds: additions, expiresAt: now + SEARCH_LEASE_MS }, updatedAt: now })]);
  request.query = query;
  request.stringProperties = strings;
  request.numericProperties = numbers;
  request.minCount = request.maxCount = 2;
  return envelope;
}

export function onMatchmakerMatched(_ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, matches: nkruntime.MatchmakerResult[]): string {
  assertMatchmakingAdmissions(nk, logger);
  if (rankedResetEpoch(nk).active) throw new Error('Ranked play is paused for maintenance');
  var entries: any[] = [];
  (matches || []).forEach(function(entry: any) {
    if (Array.isArray(entry.users)) entries = entries.concat(entry.users); else entries.push(entry);
  });
  if (entries.length !== 2) throw new Error('This queue requires exactly two players');
  var now = Date.now(), categories = getCategoriesFromDb(nk, logger, true);
  var owners = entries.map(function(entry) {
    var presence = entry.presence || entry, userId = presence.userId || presence.user_id;
    var props = entry.properties || {}, strings = entry.stringProperties || entry.string_properties || props.stringProperties || props.string_properties || props;
    var numbers = entry.numericProperties || entry.numeric_properties || props.numericProperties || props.numeric_properties || props;
    var record = readSearchOwner(nk, userId), value = record?.value, search = value?.search as SearchIntent;
    if (!userId || value?.phase !== 'searching' || !search || search.id !== strings.search_id
      || search.expiresAt <= now || search.ticketGeneration !== Number(numbers.search_generation)
      || search.sessionId !== (presence.sessionId || presence.session_id)) throw new Error('Search ownership changed');
    assertRankedConduct(nk, userId, search.mode);
    search.topics.forEach(function(key) {
      var policy = resolveCategoryRatingPolicy(categories, key);
      if (policy.mode !== search.mode || policy.version !== search.policies[key]) throw new Error('Topic rules changed');
    });
    return { userId: userId as string, record: record, value: value, search: search };
  });
  if (owners[0].userId === owners[1].userId) throw new Error('Cannot match an account with itself');
  if (owners.some(function(owner) { return owner.search.mode !== 'learning'; })) {
    assertRankedEligibility(nk, logger, owners.map(function(owner) { return owner.userId; }));
  }
  var ratings = readMatchmakingRatings(nk, logger, owners.map(function(owner) { return owner.userId; }));
  var a = owners[0], b = owners[1], ra = ratings[a.userId], rb = ratings[b.userId];
  var overlap = getPlayableCategoryKeys(nk, logger, compatibleSearchTopics(a.search, b.search, ra, rb, now));
  if (!overlap.length) throw new Error('No mutually compatible topic and rating');
  var bestGap = Math.min.apply(null, overlap.map(function(key) { return Math.abs(ra.rating(key) - rb.rating(key)); }));
  var closest = overlap.filter(function(key) { return Math.abs(ra.rating(key) - rb.rating(key)) === bestGap; });
  var category = closest[Math.floor(Math.random() * closest.length)], allocationId = nk.uuidv4(), matchId = '';
  try {
    // Nakama storage writes are transactional: both players are claimed or
    // neither is. Cancellation and duplicate callback races share these CASes.
    nk.storageWrite(owners.map(function(owner) { return ownerWrite(owner.userId, owner.record, {
      ...owner.value, phase: 'allocating', search: { ...owner.search, allocationId: allocationId, expiresAt: now + 30000 }, updatedAt: now,
    }); }));
    var configured = Number(categories[category]?.questionsPerMatch) || getQuestionsPerMatch(nk, logger);
    var countRows = nk.sqlQuery(
      'SELECT coalesce(max(unique_count),0) AS count FROM public_question_catalogue_counts(ARRAY[$1]::text[])',
      [category]
    ) as any;
    var overtime = a.search.mode !== 'learning' && configured + 15 <= 1000 && Number(countRows[0]?.count) >= configured + 15;
    matchId = nk.matchCreate('quiz_match', { category: category, parentCategory: a.search.parent,
      player1: a.userId, player2: b.userId, overtimeEnabled: overtime ? 'true' : 'false',
      ratingPolicy: JSON.stringify(resolveMatchRatingPolicyFromCategories(categories, category, 'ranked')) });
    var claimed = owners.map(function(owner) {
      var current = readSearchOwner(nk, owner.userId);
      if (current?.value?.phase !== 'allocating' || current.value.search?.allocationId !== allocationId) throw new Error('Match allocation was superseded');
      return ownerWrite(owner.userId, current, { phase: 'matched', matchId: matchId,
        startupOperationId: owner.search.id, searchStarts: owner.value.searchStarts || [], updatedAt: Date.now() });
    });
    try { nk.storageWrite(claimed); } catch (error) {
      // A lost acknowledgement after a committed pair write is still success.
      if (!owners.every(function(owner) { return readSearchOwner(nk, owner.userId)?.value?.matchId === matchId; })) throw error;
    }
    return matchId;
  } catch (error) {
    owners.forEach(function(owner) {
      try {
        var current = readSearchOwner(nk, owner.userId);
        if (current?.value?.search?.allocationId === allocationId || (matchId && current?.value?.matchId === matchId)) {
          nk.storageWrite([ownerWrite(owner.userId, current, { ...owner.value, phase: 'searching',
            search: { ...owner.search, expiresAt: Date.now() + SEARCH_LEASE_MS }, updatedAt: Date.now() })]);
        }
      } catch (cleanupError) { logger.warn('Matchmaking allocation cleanup will expire: %s', String(cleanupError)); }
    });
    if (matchId) { try { nk.matchSignal(matchId, JSON.stringify({ type: 'discard_unjoined_match' })); } catch (_) { /* Idle match expiry is the fallback. */ } }
    throw error;
  }
}
