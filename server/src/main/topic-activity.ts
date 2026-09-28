import { getCategoriesFromDb } from './config';

const CACHE_KEY = 'quiz:topic-activity:v1';
const SAMPLE_LIMIT = 10000;

/** Two discovery-label writes per match, never one per tick or question. */
export function publishMatchActivity(state: any, dispatcher: nkruntime.MatchDispatcher,
  logger: nkruntime.Logger, activity: 'playing' | 'ended'): void {
  if (state.publishedActivity === activity) return;
  try {
    dispatcher.matchLabelUpdate(JSON.stringify({
      category: state.category, parentCategory: state.parentCategory || null,
      status: activity, activity: activity,
      isChallenge: !!state.isChallenge, isTournament: !!state.isTournament, isPractice: !!state.practiceMode,
    }));
    state.publishedActivity = activity;
  } catch (error) { logger.warn('Could not update match discovery activity: ' + error); }
}

/** Aggregate only, with a short node-wide cache shared by the JS runtime pool. */
export function rpcGetTopicActivity(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, _payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  const cached = nk.localcacheGet(CACHE_KEY);
  if (typeof cached === 'string') return cached;
  const matches = nk.matchList(SAMPLE_LIMIT, true, undefined, 1, undefined, '+label.activity:playing') || [];
  const categories = getCategoriesFromDb(nk, logger);
  const counts: { [key: string]: number } = {};
  const seen: { [key: string]: boolean } = {};
  for (let index = 0; index < matches.length; index++) {
    const match = matches[index];
    if (!match.matchId || seen[match.matchId] || !match.label) continue;
    seen[match.matchId] = true;
    try {
      const label = JSON.parse(match.label);
      if (label.activity !== 'playing' || typeof label.category !== 'string'
        || !Object.prototype.hasOwnProperty.call(categories, label.category)) continue;
      counts[label.category] = (counts[label.category] || 0) + 1;
    } catch (_) { /* An unrelated match label cannot break the topic picker. */ }
  }
  const response = JSON.stringify({ topics: Object.keys(counts).map(id => ({ id: id, activeMatches: counts[id] })),
    sampled: matches.length >= SAMPLE_LIMIT, updatedAt: Date.now() });
  nk.localcachePut(CACHE_KEY, response, 5);
  return response;
}
