export interface SubtopicRatingRevision { id: string; revision: number; }

export function validateSubtopicRatingRevisions(value: any, policy: any): SubtopicRatingRevision[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || ['inherit', 'learning', 'topic', 'global'].indexOf(policy) < 0) {
    throw new Error('Choose a rating policy and reload the subtopic list before saving');
  }
  var seen: { [id: string]: boolean } = {};
  return value.map(function(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some(function(key) { return key !== 'id' && key !== 'revision'; })
      || typeof item.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.id)
      || !Number.isSafeInteger(item.revision) || item.revision < 1 || seen[item.id.toLowerCase()]) {
      throw new Error('Invalid subtopic revision. Reload the topic before saving.');
    }
    seen[item.id.toLowerCase()] = true;
    return { id: item.id.toLowerCase(), revision: item.revision };
  }).sort(function(a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
}
