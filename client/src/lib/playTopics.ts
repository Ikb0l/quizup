import type { Category } from '../shared/types/game';

export type PlayScope = 'ranked' | 'global';

// Ratings are credited to the match's leaf, never its parent. Keep containers
// only when at least one eligible child remains in this particular picker.
export function playableForBoard(categories: Category[], scope: PlayScope): Category[] {
  const parents = new Set(categories.filter(topic => topic.parentId).map(topic => topic.parentId));
  const eligible = new Set<string>();
  for (const topic of categories) {
    if (parents.has(topic.id)) continue;
    const policy = topic.effectiveRatingPolicy || 'global';
    if (policy === 'learning' || (scope === 'global' && policy !== 'global')) continue;
    eligible.add(topic.id);
    if (topic.parentId) eligible.add(topic.parentId);
  }
  return categories.filter(topic => eligible.has(topic.id));
}

export interface PlayChoice {
  parentId: string;
  subIds: string[];
  catalogue: Category[];
  expectedRating?: Category['effectiveRatingPolicy'] | null;
}

export function topicChoice(categories: Category[], id: string): PlayChoice {
  const topic = categories.find(item => item.id === id);
  return {
    parentId: topic?.parentId || id,
    subIds: topic?.parentId ? [id] : [],
    catalogue: categories,
  };
}

export function resolveChoice(categories: Category[], parentId: string, subIds: string[]) {
  const parent = categories.find(topic => topic.id === parentId && !topic.parentId);
  const children = parent ? categories.filter(topic => topic.parentId === parent.id) : [];
  const selected = new Set(subIds);
  const topics = selected.size ? children.filter(child => selected.has(child.id))
    : children.length ? children : parent ? [parent] : [];
  const available = !!parent && (!selected.size || topics.length === selected.size);
  return { parent, children, topics, available };
}

// Refreshing timers or artwork is safe. Changing which leaves will be played
// or whether they affect rating requires a new choice from the player.
export function samePlayScope(before: Category[], after: Category[]) {
  if (before.length !== after.length) return false;
  const ratings = new Map(before.map(topic => [topic.id, topic.effectiveRatingPolicy || 'global']));
  return after.every(topic => ratings.get(topic.id) === (topic.effectiveRatingPolicy || 'global'));
}

export type PlayDestination = { type: 'rankings'; id: string } | { type: 'challenge'; id: string } | { type: 'people' };
export type PlayRating = NonNullable<Category['effectiveRatingPolicy']>;
export type PlaySelection = {
  parentCategory: string;
  subcategories: string[];
  allInCategory: boolean;
  mode: 'ranked' | 'practice';
  ratingMode?: PlayRating;
};

export function playPlan(catalogue: Category[], categories: Category[], choice: PlayChoice, rating: PlayRating | '') {
  const { parent, children, topics, available } = resolveChoice(categories, choice.parentId, choice.subIds);
  const before = resolveChoice(choice.catalogue, choice.parentId, choice.subIds);
  const policies = [...new Set(topics.map(topic => topic.effectiveRatingPolicy || 'global'))];
  const changed = !available || (!!choice.expectedRating && !policies.includes(choice.expectedRating))
    || (choice.catalogue !== categories && !samePlayScope(before.topics, topics));
  const policy = policies.length === 1 ? policies[0] : rating && policies.includes(rating) ? rating : null;
  const ranked = policy ? topics.filter(topic => (topic.effectiveRatingPolicy || 'global') === policy) : [];
  // With "All" the server applies the requested rating policy. A board can
  // hide other children, so keep that subset explicit even in practice.
  const total = catalogue.filter(topic => topic.parentId === choice.parentId).length;
  function selection(mode: PlaySelection['mode']): PlaySelection | null {
    const picked = mode === 'ranked' ? ranked : topics;
    if (changed || !parent || !picked.length) return null;
    const explicit = choice.subIds.length > 0 || children.length !== total;
    return { parentCategory: parent.id, subcategories: explicit ? picked.map(topic => topic.id) : [],
      allInCategory: !explicit, mode, ...(mode === 'ranked' && policy ? { ratingMode: policy } : {}) };
  }
  return { parent, children, topics, policies, policy, ranked, changed, selection };
}
export type PlayPlan = ReturnType<typeof playPlan>;

export function recentPlayTopics(categories: Category[], history: readonly string[]) {
  const families = new Set(categories.filter(topic => topic.parentId).map(topic => topic.parentId));
  const byId = new Map(categories.map(topic => [topic.id, topic]));
  const recent: Category[] = [];
  for (const id of history) {
    const item = byId.get(id);
    if (!item || families.has(id) || (item.parentId && !byId.has(item.parentId)) || recent.includes(item)) continue;
    recent.push(item);
    if (recent.length === 3) break;
  }
  return recent;
}
