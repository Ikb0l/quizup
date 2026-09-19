import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ZodType } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { useAdminAuthStore } from '../../stores/authStore';
import { savedSchema, type ReadRequest, type WriteRequest } from './contracts';
export const COMMUNITY_KEY = ['admin', 'community'] as const;
export function useCommunityScope() {
  return useAdminAuthStore(state => state.isAuthenticated && state.admin ? state.admin.userId + ':' + state.admin.capabilities.join(',') : null);
}
export function useCommunityRead<T>(request: ReadRequest, schema: ZodType<T>, enabled = true) {
  const scope = useCommunityScope();
  return useQuery({ queryKey: [...COMMUNITY_KEY, scope, request], enabled: !!scope && enabled,
    queryFn: () => rpcWithSchema('admin_community_read', request, schema) });
}
export function useCommunityWrite() {
  const scope = useCommunityScope(); const client = useQueryClient();
  return useMutation({ mutationFn: (request: WriteRequest) => {
    const state = useAdminAuthStore.getState();
    const current = state.isAuthenticated && state.admin ? state.admin.userId + ':' + state.admin.capabilities.join(',') : null;
    if (!scope || current !== scope) throw new Error('Admin session changed. Reload before making changes.');
    return rpcWithSchema('admin_community_write', request, savedSchema);
  }, onSuccess: async () => { await client.invalidateQueries({ queryKey: [...COMMUNITY_KEY, scope] }); } });
}
