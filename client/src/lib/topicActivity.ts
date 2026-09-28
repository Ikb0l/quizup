import type { Category } from '../shared/types/game';

export interface TopicActivity {
  topics: { id: string; activeMatches: number }[];
  sampled: boolean;
  updatedAt: number;
}

/** A family appears once, with the sum of its currently played child topics. */
export function activeTopicFamilies(categories: Category[], activity: TopicActivity | null) {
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
    .sort((a, b) => b.activeMatches - a.activeMatches).slice(0, 5);
}

export function parseTopicActivity(value: unknown): TopicActivity {
  const data = value as TopicActivity | null;
  if (!data || !Array.isArray(data.topics) || !Number.isFinite(data.updatedAt)
    || typeof data.sampled !== 'boolean' || data.topics.some(row => !row || typeof row.id !== 'string'
      || !Number.isSafeInteger(row.activeMatches) || row.activeMatches < 0)) throw new Error('Invalid topic activity');
  return data;
}
