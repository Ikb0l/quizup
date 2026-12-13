import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { tournamentDetailSchema } from '../../domains/tournaments/contracts';
import TournamentOperations from './TournamentOperations';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/nakama', () => ({ default: { rpc }, adminNakama: { onAuthLoss: vi.fn() } }));
vi.mock('../../hooks/useRBAC', () => ({ useRBAC: () => ({ canPerform: () => true }) }));
vi.mock('../CompetitionRemoval', () => ({ default: () => null }));

it('can replay and adjudicate a human-bot tie, while an unfilled slot has no result actions', async () => {
  const detail = tournamentDetailSchema.parse({ tournament: {
    id: 'event', name: 'Test cup', format: 'single_elimination', bracketSize: 8, minMmr: 0, maxMmr: 10000,
    questionCount: 7, participantCount: 2, registrationStart: '2026-01-01T10:00:00Z', registrationEnd: '2026-01-01T11:00:00Z',
    tournamentStart: '2026-01-01T12:00:00Z', status: 'in_progress',
  }, participants: [], matches: [], isRegistered: false, userParticipant: null });
  const match = {
    bracketType: 'winners', roundNumber: 1, status: 'tiebreak_pending', admission: { state: 'tiebreak_pending' },
    player1Id: 'user', player1ParticipantId: 'human', player1Name: 'Ayla', player2Id: null,
  };
  rpc.mockResolvedValue({
    enabled: true, roles: ['owner'], revision: 2, policy: { timezone: 'UTC', windowMinutes: 30 },
    cases: [], windows: [], delivery: {}, matches: [
      { ...match, id: 'tie', matchNumber: 1, player2ParticipantId: 'bot', player2Name: 'Bot 1' },
      { ...match, id: 'bye', matchNumber: 2, player2ParticipantId: null, player2Name: null },
    ],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter><TournamentOperations detail={detail} /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('Ayla vs Bot 1')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /Replay/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /Decide result/ }));
  expect(screen.getByRole('option', { name: 'Bot 1' })).toBeTruthy();
});
