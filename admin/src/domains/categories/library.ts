import type { CategoryContract } from './contracts';

export function buildTopicIndex(topics: CategoryContract[]) {
  const byId = new Map(topics.map(topic => [topic.id, topic]));
  const children = new Map<string, CategoryContract[]>();
  for (const topic of topics) {
    const parent = topic.parentId && byId.has(topic.parentId) ? topic.parentId : '';
    const siblings = children.get(parent) || [];
    siblings.push(topic); children.set(parent, siblings);
  }
  function ancestors(topic: CategoryContract) {
    const result: CategoryContract[] = [];
    const visited = new Set([topic.id]);
    let parent = topic.parentId ? byId.get(topic.parentId) : undefined;
    while (parent && !visited.has(parent.id)) {
      result.unshift(parent); visited.add(parent.id);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return result;
  }
  const readiness = new Map<string, boolean>();
  function ready(topic: CategoryContract, visited = new Set<string>()): boolean {
    if (readiness.has(topic.id)) return readiness.get(topic.id)!;
    if (visited.has(topic.id)) return false;
    visited.add(topic.id);
    const descendants = children.get(topic.id) || [];
    const result = topic.isActive && ancestors(topic).every(parent => parent.isActive) && (descendants.length
      ? descendants.some(child => ready(child, new Set(visited)))
      : (topic.eligibleQuestionCount ?? topic.questionCount) >= Math.max(topic.minQuestionsRequired, topic.questionsPerMatch));
    readiness.set(topic.id, result);
    return result;
  }
  return { byId, children, ancestors, ready };
}

export function topicMatches(topic: CategoryContract, search: string, ancestors: CategoryContract[]) {
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const text = [topic.name, topic.categoryKey, topic.description || '', ...ancestors.map(parent => parent.name)].join(' ').toLocaleLowerCase();
  return words.every(word => text.includes(word));
}
