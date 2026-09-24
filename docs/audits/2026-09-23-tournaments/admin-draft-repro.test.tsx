// Run through run-admin-repro.cjs, which temporarily stages this next to the component.
// This asserts the observed defect, not the intended fixed behavior.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { TournamentSetup } from './TournamentSetupPage';
import { tournamentDetailSchema } from '../domains/tournaments/contracts';

vi.mock('../domains/tournaments/api', () => ({ updateTournament: vi.fn(), createTournament: vi.fn(), fetchTournamentDetail: vi.fn() }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({ categories: [] }) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => true }) }));
vi.mock('../lib/nakama', () => ({ default: { rpc: vi.fn() } }));
const tournament = tournamentDetailSchema.parse({ tournament: {
  id: 'audit-event', revision: 7, name: 'Original name', format: 'single_elimination', bracketSize: 8,
  minMmr: 0, maxMmr: 10000, questionCount: 7, participantCount: 2,
  registrationStart: '2026-01-01T10:00:00Z', registrationEnd: '2026-01-01T11:00:00Z',
  tournamentStart: '2026-01-01T12:00:00Z', status: 'paused',
}, participants: [], matches: [], isRegistered: false, userParticipant: null }).tournament;
function open() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    <MemoryRouter><TournamentSetup tournament={tournament}/></MemoryRouter>
  </QueryClientProvider>);
}
it('T15: editing and then restoring the original value resurrects the discarded draft on reopen', () => {
  sessionStorage.clear();
  const first = open();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Discarded edit' } });
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Original name' } });
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Original name');
  first.unmount();
  open();
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Discarded edit');
});
