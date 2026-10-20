// Optional opponent variety never participates in admission or rating policy.
// Nakama's default loop uses SHOULD scores to order an initiating ticket's
// candidates; another valid ticket can still initiate a repeat first.
export const RECENT_RANKED_OPPONENTS_KEY = 'recent_ranked_opponents';
export const RECENT_RANKED_OPPONENT_LIMIT = 3;
export const RECENT_RANKED_OPPONENT_WINDOW_MS = 30 * 60 * 1000;
export const OPPONENT_BAND_PROPERTY = 'opponent_band';
// Optional scoring has its own native-engine budget. Larger selections still
// use ordinary matchmaking; a text-length limit alone is not a DFA budget.
export const MAX_OPPONENT_PREFERENCE_TOPICS = 64;
export const MAX_OPPONENT_PREFERENCE_PATTERN_LENGTH = 12000;

interface RecentRankedOpponent { userId: string; completedAt: number; }
export interface RecentRankedOpponents { version: 1; opponents: RecentRankedOpponent[]; }

function canonicalUuid(value: any): string | null {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase() : null;
}

// Treat the entire optional value as unavailable if its structure is corrupt.
// The bounded input check also avoids scanning an unexpectedly large record.
export function normalizeRecentRankedOpponents(value: any, now: number): RecentRankedOpponents {
  var empty: RecentRankedOpponents = { version: 1, opponents: [] };
  if (!value || value.version !== 1 || !Array.isArray(value.opponents)
    || value.opponents.length > RECENT_RANKED_OPPONENT_LIMIT || !Number.isSafeInteger(now)) return empty;
  var latest: { [id: string]: RecentRankedOpponent } = {};
  for (var index = 0; index < value.opponents.length; index++) {
    var entry = value.opponents[index], userId = canonicalUuid(entry?.userId), completedAt = entry?.completedAt;
    if (!userId || !Number.isSafeInteger(completedAt) || completedAt <= 0 || completedAt > now) return empty;
    if (completedAt <= now - RECENT_RANKED_OPPONENT_WINDOW_MS) continue;
    if (!latest[userId] || latest[userId].completedAt < completedAt) latest[userId] = { userId: userId, completedAt: completedAt };
  }
  return { version: 1, opponents: Object.keys(latest).map(function(id) { return latest[id]; })
    .sort(function(a, b) { return b.completedAt - a.completedAt || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0); })
    .slice(0, RECENT_RANKED_OPPONENT_LIMIT) };
}

export function recordRecentRankedOpponent(value: any, opponentId: string, completedAt: number, now: number): RecentRankedOpponents {
  var history = normalizeRecentRankedOpponents(value, now), id = canonicalUuid(opponentId);
  if (!id || !Number.isSafeInteger(completedAt) || completedAt <= now - RECENT_RANKED_OPPONENT_WINDOW_MS || completedAt > now) return history;
  var prior = history.opponents.find(function(entry) { return entry.userId === id; });
  // Original completion time wins over receipt arrival order.
  if (prior) prior.completedAt = Math.max(prior.completedAt, completedAt);
  else history.opponents.push({ userId: id, completedAt: completedAt });
  history.opponents.sort(function(a, b) { return b.completedAt - a.completedAt || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0); });
  history.opponents = history.opponents.slice(0, RECENT_RANKED_OPPONENT_LIMIT);
  return history;
}

const UUID_HEX = '0123456789abcdef';
function uuidAlphabet(position: number): string { return [8, 13, 18, 23].indexOf(position) >= 0 ? '-' : UUID_HEX; }
function uuidRemainder(position: number): string {
  var result = '';
  while (position < 36) {
    if (uuidAlphabet(position) === '-') { result += '-'; position++; continue; }
    var count = 0;
    while (position < 36 && uuidAlphabet(position) !== '-') { position++; count++; }
    result += '[0-9a-f]' + (count > 1 ? '{' + count + '}' : '');
  }
  return result;
}

// Go/native regexp has no negative lookahead. A bounded prefix trie expresses
// the complement of at most three UUIDs using ordinary alternation/classes.
export function freshOpponentUuidPattern(opponents: string[]): string | null {
  if (!Array.isArray(opponents) || opponents.length === 0 || opponents.length > RECENT_RANKED_OPPONENT_LIMIT) return null;
  var ids: string[] = [];
  for (var index = 0; index < opponents.length; index++) {
    var id = canonicalUuid(opponents[index]);
    if (!id) return null;
    if (ids.indexOf(id) < 0) ids.push(id);
  }
  function complement(position: number, excluded: string[]): string {
    if (position === 36) return '';
    var groups: { [character: string]: string[] } = {};
    excluded.forEach(function(id) { var character = id.charAt(position); (groups[character] || (groups[character] = [])).push(id); });
    var alternatives: string[] = [], other = uuidAlphabet(position).split('').filter(function(character) { return !groups[character]; }).join('');
    if (other) alternatives.push((other.length === 1 ? other : '[' + other + ']') + uuidRemainder(position + 1));
    Object.keys(groups).sort().forEach(function(character) {
      var tail = complement(position + 1, groups[character]);
      if (tail) alternatives.push(character + tail);
    });
    return alternatives.length > 1 ? '(' + alternatives.join('|') + ')' : alternatives[0] || '';
  }
  return complement(0, ids) || null;
}

export interface OpponentPreferenceInput {
  userId: string;
  mode: string;
  globalMmr: number;
  topics: { index: number; mmr: number }[];
  query: string;
  stringProperties: { [key: string]: string };
  numericProperties: { [key: string]: number };
  rangePattern: (min: number, max: number) => string;
  now?: number;
  maxQueryLength?: number;
  maxPropertiesLength?: number;
}

export function augmentOpponentPreference(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  input: OpponentPreferenceInput): { query: string; stringProperties: { [key: string]: string }; applied: boolean } {
  var original = { query: input.query, stringProperties: input.stringProperties, applied: false };
  if (input.mode !== 'global' && input.mode !== 'topic') return original;
  var id = canonicalUuid(input.userId), now = input.now === undefined ? Date.now() : input.now;
  if (!id || !Number.isSafeInteger(now)) return original;
  var strings: { [key: string]: string } | undefined;
  try {
    var validRating = function(rating: number) { return Number.isSafeInteger(rating) && rating >= 0; };
    if (!validRating(input.globalMmr) || !Array.isArray(input.topics) || input.topics.length > 1000
      || (input.mode === 'topic' && input.topics.length === 0)
      || input.topics.some(function(topic) { return !topic || !Number.isSafeInteger(topic.index) || topic.index < 0 || !validRating(topic.mmr); })) return original;
    var band = input.mode === 'global' ? 'r' + input.globalMmr + 'u' + id
      : input.topics.map(function(topic) { return '|t' + topic.index + 'r' + topic.mmr + 'u' + id + '|'; }).join('');
    strings = { ...input.stringProperties, [OPPONENT_BAND_PROPERTY]: band };
    // Publish only this ticket's own identity/rating. Recent opponent IDs remain
    // private storage and query inputs, never notification properties.
    if (JSON.stringify([strings, input.numericProperties]).length > (input.maxPropertiesLength ?? 12000)) return original;
    var unchanged = { query: input.query, stringProperties: strings, applied: false };
    if (input.mode === 'topic' && input.topics.length > MAX_OPPONENT_PREFERENCE_TOPICS) return unchanged;
    var rows = nk.storageRead([{ collection: 'player_data', key: RECENT_RANKED_OPPONENTS_KEY, userId: input.userId }]);
    var row = rows.find(function(item) { return item.collection === 'player_data' && item.key === RECENT_RANKED_OPPONENTS_KEY && item.userId === input.userId; });
    var history = normalizeRecentRankedOpponents(row?.value, now);
    var fresh = freshOpponentUuidPattern(history.opponents.map(function(opponent) { return opponent.userId; }));
    if (!fresh) return unchanged;
    // Share the UUID suffix across all topic branches. Repeating its complement
    // per topic exceeds Vellum's 10,000-state automaton limit even with 13 topics
    // and one recent opponent. That failure happens during native search, after
    // ticket admission, so a JavaScript try/catch cannot recover it.
    var pattern = input.mode === 'global' ? 'r' + input.rangePattern(input.globalMmr - 25, input.globalMmr + 25) + 'u' + fresh
      : '.*[|](' + input.topics.map(function(topic) { return 't' + topic.index + 'r' + input.rangePattern(topic.mmr - 25, topic.mmr + 25); }).join('|') + ')u' + fresh + '[|].*';
    if (pattern.length > MAX_OPPONENT_PREFERENCE_PATTERN_LENGTH) return unchanged;
    // Nakama 3.21.1's BlugeInMemoryConfig uses constantSimilarity. The existing
    // close-band ^3 stays stronger than this ^0.5; freshness is only in that
    // same band, and never changes the query's mandatory compatibility terms.
    var preference = ' properties.' + OPPONENT_BAND_PROPERTY + ':/' + pattern + '/^0.5';
    if (input.query.length + preference.length > (input.maxQueryLength ?? 60000)) return unchanged;
    return { query: input.query + preference, stringProperties: strings, applied: true };
  } catch (error) {
    logger.warn('Optional ranked opponent preference unavailable: %s', String(error));
    // Still provide the authoritative candidate property if only the optional
    // history read failed, so other players can score this candidate normally.
    return { query: input.query, stringProperties: strings || input.stringProperties, applied: false };
  }
}
