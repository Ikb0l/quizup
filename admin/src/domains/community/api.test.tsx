import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import { useCommunityRead, useCommunityWrite } from './api';
import { queueSchema } from './contracts';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), state: { isAuthenticated: true, admin: { userId: 'admin-1', capabilities: ['community.view', 'community.moderate'] } } }));
vi.mock('../../lib/rpc', () => ({ default: (...args: unknown[]) => mocks.rpc(...args) }));
vi.mock('../../stores/authStore', () => ({ useAdminAuthStore: Object.assign((selector: (state: typeof mocks.state) => unknown) => selector(mocks.state), { getState: () => mocks.state }) }));
function context() { const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); return { client, wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }; }
beforeEach(() => { mocks.rpc.mockReset(); mocks.state = { isAuthenticated: true, admin: { userId: 'admin-1', capabilities: ['community.view', 'community.moderate'] } }; });
it('isolates cached community evidence between accounts and capabilities', async () => {
  mocks.rpc.mockResolvedValue({ items: [], nextCursor: null }); const { client, wrapper } = context();
  const view = renderHook(() => useCommunityRead({ view: 'queue', status: 'pending', limit: 25 }, queueSchema), { wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  mocks.state.admin = { userId: 'admin-2', capabilities: ['community.view'] }; view.rerender();
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
  const keys = client.getQueryCache().getAll().map(query => query.queryKey[2]);
  expect(keys).toEqual(['admin-1:community.view,community.moderate', 'admin-2:community.view']);
});
it('blocks a mutation created under a previous account even if its form callback survives', async () => {
  const { wrapper } = context(); const view = renderHook(() => useCommunityWrite(), { wrapper });
  const mutate = view.result.current.mutateAsync;
  mocks.state.admin = { userId: 'admin-2', capabilities: ['community.view', 'community.moderate'] };
  await act(async () => { await expect(mutate({ operation: 'moderate', requestId: 'request-1', reason: 'Reviewed evidence', expectedRevision: 2, targetType: 'post', targetId: 'post-1', decision: 'approve' })).rejects.toThrow('Admin session changed'); });
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('invalidates canonical community state only after a successful mutation', async () => {
  const { client, wrapper } = context(); const invalidate = vi.spyOn(client, 'invalidateQueries');
  mocks.rpc.mockResolvedValueOnce({ success: true, revision: 3 });
  const view = renderHook(() => useCommunityWrite(), { wrapper });
  await act(async () => { await view.result.current.mutateAsync({ operation: 'lock', requestId: 'request-2', reason: 'Pause discussion', expectedRevision: 2, targetType: 'post', targetId: 'post-1', value: true }); });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin', 'community', 'admin-1:community.view,community.moderate'] });
  expect(mocks.rpc).toHaveBeenCalledWith('admin_community_write', expect.objectContaining({ requestId: 'request-2', expectedRevision: 2 }), expect.anything());
});
