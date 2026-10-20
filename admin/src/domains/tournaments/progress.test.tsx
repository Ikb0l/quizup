import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  fetchTournamentProgress,
  getTournamentDetailQueryKey,
  getTournamentsListQueryKey,
  useRecoverTournamentProgressMutation,
  useTournamentProgressQuery,
} from './api';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));

let client: QueryClient;
let state: string;
let failRead: boolean;
let recoveryError: Error | null;
function snapshot(id = 'cup') {
  return {
    tournament: {
      id,
      name: 'Championship',
      status: state,
      format: 'single_elimination',
      currentRound: 1,
      totalRounds: 7,
      bracketSize: 128,
    },
    summary: { pending: 63, ready: 64 },
    rounds: [],
    checkedAt: '2026-09-06T12:00:00Z',
    lastProgressionAt: null,
    readinessTimeoutMs: 60000,
    matches: [],
    locks: [],
    recovery: { allowed: state === 'in_progress', explanation: 'Run scheduled progression for this event.' },
  };
}
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
async function advance(ms = 1) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
const calls = (id: string) => rpc.mock.calls.filter(([name]) => name === id).length;

beforeEach(() => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 30000, gcTime: Infinity, refetchOnWindowFocus: false },
      mutations: { retry: 2 },
    },
  });
  state = 'in_progress';
  failRead = false;
  recoveryError = null;
  rpc.mockReset();
  rpc.mockImplementation(async (id: string, payload: { tournamentId: string }) => {
    if (id === 'admin_get_tournament_progress_snapshot') {
      if (failRead) throw new Error('Diagnostics connection unavailable');
      return snapshot(payload.tournamentId);
    }
    if (id === 'admin_recover_tournament_progress') {
      state = 'completed';
      if (recoveryError) throw recoveryError;
      return {
        success: true,
        message: 'Progression check requested.',
        snapshot: snapshot(payload.tournamentId),
      };
    }
    throw new Error(`Unexpected RPC ${id}`);
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

it('polls diagnostics every 15 seconds without running recovery', async () => {
  const { result, unmount } = renderHook(() => useTournamentProgressQuery('cup'), { wrapper });
  await advance();
  state = 'paused';
  await advance(15001);
  expect(result.current.data?.tournament.status).toBe('paused');
  expect(calls('admin_get_tournament_progress_snapshot')).toBe(2);
  expect(calls('admin_recover_tournament_progress')).toBe(0);
  unmount();
  await advance(30000);
  expect(calls('admin_get_tournament_progress_snapshot')).toBe(2);
});

it('suspends background polling and refreshes on focus even inside the freshness window', async () => {
  const { result } = renderHook(() => useTournamentProgressQuery('cup'), { wrapper });
  await advance();
  act(() => {
    focusManager.setFocused(false);
  });
  state = 'paused';
  await advance(15001);
  expect(calls('admin_get_tournament_progress_snapshot')).toBe(1);
  act(() => {
    focusManager.setFocused(true);
  });
  await advance();
  expect(result.current.data?.tournament.status).toBe('paused');
  expect(calls('admin_get_tournament_progress_snapshot')).toBe(2);
});

it('retains the last snapshot with an error when refresh fails', async () => {
  const { result } = renderHook(() => useTournamentProgressQuery('cup'), { wrapper });
  await advance();
  failRead = true;
  await advance(15001);
  expect(result.current.data?.checkedAt).toBe('2026-09-06T12:00:00Z');
  expect(result.current.isError).toBe(true);
  expect(result.current.error?.message).toBe('Diagnostics connection unavailable');
  failRead = false;
  state = 'paused';
  act(() => {
    void result.current.refetch();
  });
  await advance();
  expect(result.current.isError).toBe(false);
  expect(result.current.data?.tournament.status).toBe('paused');
});

it('does not present another event snapshot while a new event is loading', async () => {
  const { result, rerender } = renderHook(({ id }) => useTournamentProgressQuery(id), {
    wrapper,
    initialProps: { id: 'cup' },
  });
  await advance();
  rpc.mockImplementation(() => new Promise(() => {}));
  rerender({ id: 'another-cup' });
  expect(result.current.data).toBeUndefined();
  expect(result.current.isLoading).toBe(true);
});

it('does not request diagnostics without a tournament ID', async () => {
  renderHook(() => useTournamentProgressQuery(undefined), { wrapper });
  await advance(30001);
  expect(rpc).not.toHaveBeenCalled();
});

for (const failed of [false, true]) {
  it(`reconciles event and diagnostics after ${failed ? 'a lost recovery response' : 'a successful recovery'} without automatic retry`, async () => {
    const error = new Error('Response lost after server completed');
    if (failed) recoveryError = error;
    const detailKey = getTournamentDetailQueryKey('cup');
    const listKey = getTournamentsListQueryKey({});
    client.setQueryData(detailKey, { status: 'in_progress' });
    client.setQueryData(listKey, { status: 'in_progress' });
    const { result } = renderHook(
      () => ({ query: useTournamentProgressQuery('cup'), mutation: useRecoverTournamentProgressMutation() }),
      { wrapper }
    );
    await advance();
    act(() => {
      result.current.mutation.mutate('cup');
    });
    await advance(5000);
    expect(calls('admin_recover_tournament_progress')).toBe(1);
    expect(result.current.query.data?.tournament.status).toBe('completed');
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(true);
    if (failed) expect(result.current.mutation.error).toBe(error);
    else expect(result.current.mutation.data?.message).toBe('Progression check requested.');
  });
}

it('rejects a partial/old snapshot instead of showing missing checks as healthy', async () => {
  rpc.mockResolvedValueOnce({ tournament: snapshot().tournament, summary: {}, rounds: [] });
  await expect(fetchTournamentProgress('cup')).rejects.toThrow('Invalid RPC response at checkedAt');
});
