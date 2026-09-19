import type { CommunityWriteRequest } from '../shared/types/community';

type Intent = Omit<CommunityWriteRequest, 'requestId'>;
function signature(ownerId: string, intent: Intent) {
  return JSON.stringify([ownerId, intent], (_key, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
}

/** Keep uncertain writes replayable, including a commit followed by response loss.
 * A confirmed success clears its receipt so a later action is a new mutation. */
export function createCommunityWriteRetry() {
  const uncertain = new Map<string, CommunityWriteRequest>();
  return {
    prepare(ownerId: string, intent: Intent): CommunityWriteRequest {
      const key = signature(ownerId, intent);
      const previous = uncertain.get(key);
      if (previous) return previous;
      const request = { ...JSON.parse(JSON.stringify(intent)), requestId: crypto.randomUUID() } as CommunityWriteRequest;
      uncertain.set(key, request);
      return request;
    },
    complete(ownerId: string, request: CommunityWriteRequest) {
      const { requestId, ...intent } = request;
      const key = signature(ownerId, intent);
      if (uncertain.get(key)?.requestId === requestId) uncertain.delete(key);
    },
  };
}
