import type { Category } from '../shared/types/game';

export interface TopicActivity {
  topics: { id: string; activeMatches: number }[];
  sampled: boolean;
  updatedAt: number;
}

/** A family appears once, with the sum of its currently played child topics. */
export function activeTopicFamilies(categories: Category[], activity: TopicActivity | null, limit = 5) {
  if (!activity) return [];
  const byId = new Map(categories.map(category => [category.id, category]));
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const row of activity.topics) {
    const category = byId.get(row.id);
    if (!category || seen.has(row.id) || !Number.isSafeInteger(row.activeMatches) || row.activeMatches <= 0) continue;
    seen.add(row.id);
    const parentId = category.parentId || category.id;
    counts.set(parentId, (counts.get(parentId) || 0) + row.activeMatches);
  }
  return categories.filter(category => !category.parentId && counts.has(category.id))
    .map(category => ({ category, activeMatches: counts.get(category.id)! }))
    .sort((a, b) => b.activeMatches - a.activeMatches).slice(0, limit);
}

/** Four quick choices, reserving the first slot for a wholly global-rated
 * family. Mixed-policy families still use the explicit setup rating chooser. */
export function quickPlayTopics(categories: Category[], activity: TopicActivity | null) {
  const counts = new Map(activeTopicFamilies(categories, activity, categories.length)
    .map(row => [row.category.id, row.activeMatches]));
  const ranked = categories.filter(category => !category.parentId).map(category => {
    const children = categories.filter(child => child.parentId === category.id);
    const playable = children.length ? children : [category];
    return { category, global: playable.every(topic => (topic.effectiveRatingPolicy || 'global') === 'global') };
  }).sort((a, b) => (counts.get(b.category.id) || 0) - (counts.get(a.category.id) || 0));
  const featured = ranked.find(row => row.global);
  return (featured ? [featured, ...ranked.filter(row => row !== featured)] : ranked).slice(0, 4);
}

export function parseTopicActivity(value: unknown): TopicActivity {
  const data = value as TopicActivity | null;
  if (!data || !Array.isArray(data.topics) || !Number.isFinite(data.updatedAt)
    || typeof data.sampled !== 'boolean' || data.topics.some(row => !row || typeof row.id !== 'string'
      || !Number.isSafeInteger(row.activeMatches) || row.activeMatches < 0)) throw new Error('Invalid topic activity');
  return data;
}
