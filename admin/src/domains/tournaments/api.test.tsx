import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchTournaments,
  reportTournamentMatchResult,
  startTournament,
  useStartTournamentMutation,
  useTournamentDetailQuery,
  useTournamentsQuery,
} from './api';
import { tournamentDetailSchema } from './contracts';

const { rpc } = vi.hoisted(() => ({
  rpc: vi.fn<(rpcId: string, payload?: object) => Promise<unknown>>(),
}));

// Keep query observers, mutation lifecycle, and response schemas real.
vi.mock('../../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));

let status: string;
let startOnServer: () => Promise<unknown>;
const clients: QueryClient[] = [];

function tournament() {
  return {
    id: 'cup-128',
    name: 'English championship',
    format: 'single_elimination',
    bracketSize: 128,
    category: 'tenses',
    minMmr: 0,
    maxMmr: 10000,
    questionCount: 7,
    registrationStart: '2026-09-06T09:00:00Z',
    registrationEnd: '2026-09-06T10:00:00Z',
    tournamentStart: '2026-09-06T11:00:00Z',
    status,
    participantCount: 128,
  };
}

function wrapper({ mutationRetry = 0 } = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30000,
        gcTime: Infinity,
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: mutationRetry },
    },
  });
  clients.push(client);
  return function TestProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function useObservedTournament() {
  return {
    list: useTournamentsQuery({}),
    detail: useTournamentDetailQuery('cup-128'),
    start: useStartTournamentMutation(),
  };
}

async function advance(milliseconds = 1) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

function requestCount(id: string) {
  return rpc.mock.calls.filter(([rpcId]) => rpcId === id).length;
}

beforeEach(() => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  status = 'upcoming';
  startOnServer = async () => {
    status = 'in_progress';
    return { success: true, tournamentId: 'cup-128' };
  };
  rpc.mockReset();
  rpc.mockImplementation(async (id) => {
    if (id === 'get_tournaments') return { tournaments: [tournament()] };
    if (id === 'get_tournament_details') {
      return {
        tournament: tournament(),
        participants: [],
        matches: [],
        isRegistered: false,
        userParticipant: null,
      };
    }
    if (id === 'admin_start_tournament') return startOnServer();
    throw new Error(`Unexpected RPC: ${id}`);
  });
});

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('admin tournament status synchronization', () => {
  it('refreshes mounted list and detail every 15 seconds, then stops after unmount', async () => {
    const { result, unmount } = renderHook(useObservedTournament, { wrapper: wrapper() });
    await advance();
    expect(result.current.list.data?.tournaments[0].status).toBe('upcoming');
    expect(result.current.detail.data?.tournament.status).toBe('upcoming');

    // Another admin or the scheduler advances the event without a local mutation.
    status = 'in_progress';
    await advance(14000);
    expect(result.current.list.data?.tournaments[0].status).toBe('upcoming');
    expect(result.current.detail.data?.tournament.status).toBe('upcoming');
    await advance(1001);
    expect(result.current.list.data?.tournaments[0].status).toBe('in_progress');
    expect(result.current.detail.data?.tournament.status).toBe('in_progress');
    expect(requestCount('get_tournaments')).toBe(2);
    expect(requestCount('get_tournament_details')).toBe(2);

    unmount();
    await advance(30000);
    expect(requestCount('get_tournaments')).toBe(2);
    expect(requestCount('get_tournament_details')).toBe(2);
  });

  it('refreshes fresh cached list and detail on focus despite the app default disabling it', async () => {
    const { result } = renderHook(useObservedTournament, { wrapper: wrapper() });
    await advance();
    expect(result.current.detail.data?.tournament.status).toBe('upcoming');
    act(() => {
      focusManager.setFocused(false);
    });
    status = 'registration';
    await advance(1000);
    act(() => {
      focusManager.setFocused(true);
    });
    await advance();

    // The data is still inside the 30-second freshness window.
    expect(result.current.list.data?.tournaments[0].status).toBe('registration');
    expect(result.current.detail.data?.tournament.status).toBe('registration');
    expect(requestCount('get_tournaments')).toBe(2);
    expect(requestCount('get_tournament_details')).toBe(2);
  });

  it('reconciles server state after a start timeout and keeps the original error', async () => {
    const error = new Error('The start request timed out');
    startOnServer = async () => {
      status = 'in_progress'; // The server committed before the connection failed.
      throw error;
    };
    const { result } = renderHook(useObservedTournament, { wrapper: wrapper() });
    await advance();
    expect(result.current.detail.data?.tournament.status).toBe('upcoming');
    act(() => {
      result.current.start.mutate('cup-128');
    });
    await advance(5000);

    expect(requestCount('admin_start_tournament')).toBe(1);
    expect(result.current.start.isError).toBe(true);
    expect(result.current.start.error).toBe(error);
    expect(result.current.list.data?.tournaments[0].status).toBe('in_progress');
    expect(result.current.detail.data?.tournament.status).toBe('in_progress');
    expect(requestCount('get_tournaments')).toBeGreaterThan(1);
    expect(requestCount('get_tournament_details')).toBeGreaterThan(1);

    await advance(15000);
    expect(result.current.start.error).toBe(error);
    expect(requestCount('admin_start_tournament')).toBe(1);
  });

  it('never repeats a start automatically even if the client enables mutation retries', async () => {
    const error = new Error('The start request timed out');
    startOnServer = async () => {
      throw error;
    };
    const { result } = renderHook(useStartTournamentMutation, {
      wrapper: wrapper({ mutationRetry: 2 }),
    });
    act(() => {
      result.current.mutate('cup-128');
    });
    await advance(5000);

    expect(requestCount('admin_start_tournament')).toBe(1);
    expect(result.current.isError).toBe(true);
    expect(result.current.error).toBe(error);
  });

  it('refreshes list and detail immediately after a successful start', async () => {
    const { result } = renderHook(useObservedTournament, { wrapper: wrapper() });
    await advance();
    act(() => {
      result.current.start.mutate('cup-128');
    });
    await advance();

    expect(result.current.start.isSuccess).toBe(true);
    expect(result.current.list.data?.tournaments[0].status).toBe('in_progress');
    expect(result.current.detail.data?.tournament.status).toBe('in_progress');
    expect(requestCount('admin_start_tournament')).toBe(1);
  });

  it('does not fetch a missing tournament ID when polling or focus resumes', async () => {
    renderHook(() => useTournamentDetailQuery(undefined), { wrapper: wrapper() });
    await advance(15001);
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await advance();
    expect(rpc).not.toHaveBeenCalled();
  });
});

it('preserves the already-started acknowledgement while allowing ordinary start responses', async () => {
  rpc.mockResolvedValueOnce({ success: true, tournamentId: 'cup-128', alreadyStarted: true });
  await expect(startTournament('cup-128')).resolves.toEqual({
    success: true,
    tournamentId: 'cup-128',
    alreadyStarted: true,
  });
  rpc.mockResolvedValueOnce({ success: true, tournamentId: 'cup-128' });
  await expect(startTournament('cup-128')).resolves.toEqual({ success: true, tournamentId: 'cup-128' });
});

it('sends the selected bot slot in a manual result with tied scores', async () => {
  rpc.mockResolvedValueOnce({ success: true, tournamentMatchId: 'm1' });
  await reportTournamentMatchResult({ tournamentId: 'cup-128', tournamentMatchId: 'm1',
    winnerSlot: 2, winnerId: null, player1Score: 0, player2Score: 0 });
  expect(rpc).toHaveBeenCalledWith('report_tournament_match_result', {
    tournamentMatchId: 'm1', winnerSlot: 2, winnerId: null,
    player1Score: 0, player2Score: 0,
  });
});

it('keeps legacy coin and badge values visible in tournament detail', () => {
  const parsed = tournamentDetailSchema.parse({
    tournament: { ...tournament(), rewards: { '1st': { mmr_bonus: 50, coins: 100, badge: 'champion' } } },
    participants: [], matches: [], isRegistered: false, userParticipant: null,
  });
  expect(parsed.tournament.rewards['1st']).toEqual({ mmr_bonus: 50, coins: 100, badge: 'champion' });
});

it('passes archive filters to the RPC as well as the query cache key', async () => {
  await fetchTournaments({ archivedOnly: true, includeArchived: true });
  expect(rpc).toHaveBeenCalledWith('get_tournaments', expect.objectContaining({ archivedOnly: true, includeArchived: true }));
});
