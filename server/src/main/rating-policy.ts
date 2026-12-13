import { getCategoriesFromDb } from './config';

// Standalone Top-Ns use ranked activity since the last ranked reset.
// Season championship rosters are frozen by the season workflow instead.
export const RANKED_QUALIFICATION_SOURCE = 'legacy-v1';

export type RatingMode = 'learning' | 'topic' | 'global';
export type MatchMode = 'ranked' | 'practice' | 'bot' | 'challenge' | 'tournament';
export interface MatchRatingPolicy {
  version: 1;
  mode: RatingMode;
  category: string;
  categoryPolicyVersion: string;
  seasonId: string;
  formulaVersion: 'fixed-30-v1';
  global: boolean;
  topic: boolean;
  forfeitMultiplier: 1;
}

export function resolveMatchMode(state: any): MatchMode {
  if (state.isTournament) return 'tournament';
  if (state.practiceMode) return 'practice';
  if (state.isChallenge || state.isRematch) return 'challenge';
  if (state.botMatch || Object.keys(state.players || {}).some(function(id) { return state.players[id].isBot; })) return 'bot';
  return 'ranked';
}

export function resolveCategoryRatingPolicy(categories: {[key: string]: any}, category: string): {
  mode: RatingMode; source: string; version: string;
} {
  var current = categories[category], seen: {[key: string]: boolean} = {}, versions: string[] = [];
  if (!current) throw new Error('Rating policy is unavailable for this topic');
  while (current) {
    var key = String(current.categoryKey || current.id);
    if (seen[key]) throw new Error('Category rating inheritance contains a cycle');
    seen[key] = true;
    // Pre-migration rows retain the old explicit global behavior. New rows have
    // an explicit learning/inherit default supplied by the migration/admin API.
    var raw = current.ratingPolicy === undefined || current.ratingPolicy === null ? 'global' : current.ratingPolicy;
    versions.push(key + ':' + (current.ratingPolicyVersion || 1) + ':' + raw);
    if (raw === 'learning' || raw === 'topic' || raw === 'global') {
      return { mode: raw, source: key, version: versions.join('/') };
    }
    if (raw !== 'inherit') throw new Error('Invalid category rating policy');
    if (!current.parentId) return { mode: 'learning', source: key, version: versions.join('/') };
    var parentId = current.parentId;
    current = Object.keys(categories).map(function(id) { return categories[id]; }).find(function(item) { return item.id === parentId; });
    if (!current) throw new Error('Parent rating policy is unavailable');
  }
  throw new Error('Rating policy is unavailable');
}

export function resolveMatchRatingPolicy(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  category: string, mode: MatchMode, tournamentUnrated = false): MatchRatingPolicy {
  return resolveMatchRatingPolicyFromCategories(getCategoriesFromDb(nk, logger), category, mode, tournamentUnrated);
}

export function resolveMatchRatingPolicyFromCategories(categories: {[key: string]: any},
  category: string, mode: MatchMode, tournamentUnrated = false): MatchRatingPolicy {
  var resolved = resolveCategoryRatingPolicy(categories, category);
  var ratedMode = (mode === 'ranked' || mode === 'tournament') && !tournamentUnrated;
  var impact: RatingMode = ratedMode ? resolved.mode : 'learning';
  return { version: 1, mode: impact, category: category, categoryPolicyVersion: resolved.version,
    seasonId: RANKED_QUALIFICATION_SOURCE, formulaVersion: 'fixed-30-v1', global: impact === 'global',
    topic: impact === 'global' || impact === 'topic', forfeitMultiplier: 1 };
}

// Only absent policy is legacy. A malformed new receipt must never be silently
// promoted to global-rated on replay.
export function validateMatchRatingPolicy(value: any, category: string): MatchRatingPolicy | undefined {
  if (value === undefined || value === null) return undefined;
  if (value.version !== 1 || value.category !== category || value.formulaVersion !== 'fixed-30-v1'
    || typeof value.categoryPolicyVersion !== 'string' || !value.categoryPolicyVersion.trim()
    || value.seasonId !== RANKED_QUALIFICATION_SOURCE || value.forfeitMultiplier !== 1
    || ['learning', 'topic', 'global'].indexOf(value.mode) < 0
    || value.global !== (value.mode === 'global') || value.topic !== (value.mode !== 'learning')) {
    throw new Error('Frozen match rating policy is invalid');
  }
  return value as MatchRatingPolicy;
}
