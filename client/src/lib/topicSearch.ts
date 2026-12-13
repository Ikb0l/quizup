import type { Category } from '../shared/types/game';

type SearchableTopic = Pick<Category, 'name' | 'description' | 'categoryType' | 'parentId' | 'id'>;

// Keep display text intact. Normalize both stored labels and typed input,
// including the different apostrophes produced by Uzbek keyboards.
export function normalizeTopicQuery(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/['’‘ʻʼ`]/gu, '')
    .replace(/\s*[\p{Pd}−]\s*/gu, '-')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .replace(/\s+/gu, ' ').trim();
}

const aliases = new Map([
  ['geografiya', 'geography'],
  ['geography', 'geografiya'],
  ['matematika', 'mathematics'],
  ['mathematics', 'matematika'],
]);

export function indexTopics<T extends SearchableTopic>(topics: readonly T[]) {
  const names = new Map(topics.map(topic => [topic.id, normalizeTopicQuery(topic.name)]));
  return topics.map(topic => {
    const name = names.get(topic.id)!;
    const parent = topic.parentId ? names.get(topic.parentId) : undefined;
    const labels = [
      aliases.get(name), parent, parent && aliases.get(parent),
      topic.categoryType === 'vocabulary' && 'vocabulary lugat',
      topic.description && normalizeTopicQuery(topic.description),
    ].filter((value): value is string => !!value);
    return { topic, name, compactName: name.replace(/[\s-]/g, ''), labels };
  });
}

export function searchTopicIndex<T extends SearchableTopic>(
  index: ReturnType<typeof indexTopics<T>>, input: string, include?: (topic: T) => boolean,
): T[] {
  const query = normalizeTopicQuery(input);
  const compact = query.replace(/[\s-]/g, '');
  // Stable relevance buckets retain the organizer’s order within each group.
  const matches: T[][] = [[], [], [], []];
  for (const { topic, name, compactName, labels } of index) {
    if (include && !include(topic)) continue;
    if (!query || name === query) matches[0].push(topic);
    else if (name.startsWith(query)) matches[1].push(topic);
    else if (name.includes(query)) matches[2].push(topic);
    else if (compact && compactName.includes(compact)) matches[3].push(topic);
    else if (labels.some(label => label.includes(query))) matches[3].push(topic);
  }
  return matches.flat();
}

export function searchTopics<T extends SearchableTopic>(topics: readonly T[], input: string) {
  return searchTopicIndex(indexTopics(topics), input);
}
