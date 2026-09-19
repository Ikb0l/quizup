import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { TournamentSetup } from './TournamentSetupPage';
import { tournamentDetailSchema } from '../domains/tournaments/contracts';

const { update, fetchDetail, rpc } = vi.hoisted(() => ({ update: vi.fn(), fetchDetail: vi.fn(), rpc: vi.fn() }));
vi.mock('../domains/tournaments/api', () => ({ updateTournament: update, createTournament: vi.fn(), fetchTournamentDetail: fetchDetail }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({ categories: [] }) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => true }) }));
vi.mock('../lib/nakama', () => ({ default: { rpc } }));
const tournament = tournamentDetailSchema.parse({ tournament: {
  id: 'event', revision: 7, name: 'Paused event', description: 'Original description', format: 'single_elimination',
  bracketSize: 8, minMmr: 0, maxMmr: 10000, questionCount: 7, participantCount: 2,
  registrationStart: '2026-01-01T10:00:00Z', registrationEnd: '2026-01-01T11:00:00Z', tournamentStart: '2026-01-01T12:00:00Z', status: 'paused',
}, participants: [], matches: [], isRegistered: false, userParticipant: null }).tournament;
beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); update.mockResolvedValue({ success: true }); });
function open() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter><TournamentSetup tournament={tournament}/></MemoryRouter></QueryClientProvider>);
}
it('paused events send only editable fields and the expected revision', async () => {
  open(); fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed event' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' })); fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0][0]).toEqual({ tournamentId: 'event', expectedRevision: 7, name: 'Renamed event', description: 'Original description', allowSpectators: true });
  expect(rpc).not.toHaveBeenCalled();
});
it('stale edits require explicit field choices before rebasing onto the latest revision', async () => {
  update.mockRejectedValueOnce(new Error('EDIT_CONFLICT: Event changed'));
  fetchDetail.mockResolvedValue({ tournament: { ...tournament, revision: 8, description: 'Other editor description' } });
  open(); fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My edited name' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' })); fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Compare latest event' }));
  const apply = await screen.findByRole('button', { name: 'Apply reviewed choices' }); expect((apply as HTMLButtonElement).disabled).toBe(true);
  const mine = screen.getAllByRole('radio').find(input => input.getAttribute('name') === 'merge-name')!;
  const latestDescription = screen.getAllByRole('radio').filter(input => input.getAttribute('name') === 'merge-description')[1];
  fireEvent.click(mine); fireEvent.click(latestDescription); fireEvent.click(apply);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' })); fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1][0]).toMatchObject({ expectedRevision: 8, name: 'My edited name', description: 'Other editor description' });
});
