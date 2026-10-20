import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import rpcWithSchema from '../../lib/rpc';
import adminNakama from '../../lib/nakama';
import { useAdminAuthStore } from '../../stores/authStore';
import { fairPlayDetailSchema, fairPlayListSchema, fairPlayReviewResultSchema,
  type FairPlayDetail, type FairPlayReviewRequest, type FairPlayStatus } from './contracts';

export const FAIR_PLAY_KEY = ['admin', 'fair-play'] as const;
export function fairPlayScope() {
  const state = useAdminAuthStore.getState();
  return state.isAuthenticated && state.admin?.capabilities.includes('fair_play.view')
    ? state.admin.userId + ':' + adminNakama.getAuthEpoch() + ':' + [...state.admin.capabilities].sort().join(',') : null;
}
function useScope() {
  return useAdminAuthStore(state => state.isAuthenticated && state.admin?.capabilities.includes('fair_play.view')
    ? state.admin.userId + ':' + adminNakama.getAuthEpoch() + ':' + [...state.admin.capabilities].sort().join(',') : null);
}
function assertScope(scope: string | null, signal?: AbortSignal) {
  if (!scope || scope !== fairPlayScope() || signal?.aborted) throw new Error('The admin session changed. Reopen this review.');
}
export class FairPlayReviewError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'FairPlayReviewError'; }
}
function recheckPermissions(error: unknown, scope: string | null, client: QueryClient) {
  const denied = error instanceof FairPlayReviewError ? error.code === 'permission'
    : error instanceof Error && /admin access required|admin access has been revoked|Missing required admin capability/i.test(error.message);
  if (!denied || !scope || scope !== fairPlayScope()) return;
  void client.cancelQueries({ queryKey: [...FAIR_PLAY_KEY, scope] });
  client.removeQueries({ queryKey: [...FAIR_PLAY_KEY, scope] });
  // A fresh session check updates capabilities or invalidates the session.
  // Do not retain previously loaded private evidence after explicit denial.
  void useAdminAuthStore.getState().checkSession().catch(() => undefined);
}
export function useFairPlayList(status?: FairPlayStatus) {
  const scope = useScope(), client = useQueryClient();
  return useInfiniteQuery({ queryKey: [...FAIR_PLAY_KEY, scope, 'list', status || 'all'], enabled: !!scope,
    initialPageParam: '', queryFn: async ({ pageParam, signal }) => {
      assertScope(scope, signal);
      try {
        const result = await rpcWithSchema('admin_fair_play_list', { status, limit: 20, ...(pageParam ? { cursor: pageParam } : {}) }, fairPlayListSchema);
        assertScope(scope, signal); return result;
      } catch (error) { recheckPermissions(error, scope, client); throw error; }
    }, getNextPageParam: page => page.nextCursor || undefined });
}
export function useFairPlayDetail(id: string) {
  const scope = useScope(), client = useQueryClient();
  return useQuery({ queryKey: [...FAIR_PLAY_KEY, scope, 'detail', id], enabled: !!scope && !!id,
    queryFn: async ({ signal }) => {
      assertScope(scope, signal);
      try {
        const result = await rpcWithSchema('admin_fair_play_get', { id }, fairPlayDetailSchema);
        assertScope(scope, signal); return result;
      } catch (error) { recheckPermissions(error, scope, client); throw error; }
    } });
}
export function useFairPlayReview() {
  const scope = useScope(), client = useQueryClient();
  return useMutation({ mutationFn: async (input: FairPlayReviewRequest) => {
    assertScope(scope);
    try {
      const response = await rpcWithSchema('admin_fair_play_review', input, fairPlayReviewResultSchema);
      assertScope(scope);
      if (!response.ok) throw new FairPlayReviewError(response.error.code, response.error.message);
      return response.detail;
    } catch (error) { recheckPermissions(error, scope, client); throw error; }
  }, onSuccess: detail => {
    if (scope !== fairPlayScope()) return;
    client.setQueryData<FairPlayDetail>([...FAIR_PLAY_KEY, scope, 'detail', detail.case.id], prior =>
      prior && prior.case.revision > detail.case.revision ? prior : detail);
    // The mutation is already committed. A refresh failure must never turn it
    // into a failed save or cause a second operation to be submitted.
    void client.invalidateQueries({ queryKey: [...FAIR_PLAY_KEY, scope, 'list'] }).catch(() => undefined);
  } });
}
