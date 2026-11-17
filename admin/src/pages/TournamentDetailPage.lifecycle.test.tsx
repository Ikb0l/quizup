import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { tournamentDetailSchema, type TournamentDetail } from '../domains/tournaments/contracts';
import TournamentDetailPage from './TournamentDetailPage';

const { detailState, refetch } = vi.hoisted(() => ({
  detailState: { detail: null as TournamentDetail | null },
  refetch: vi.fn(),
}));

vi.mock('../domains/tournaments/api', () => {
  const mutation = () => ({ mutateAsync: vi.fn() });
  return {
    useCancelTournamentMutation: mutation,
    useDisqualifyTournamentParticipantMutation: mutation,
    useForfeitTournamentParticipantMutation: mutation,
    usePauseTournamentMutation: mutation,
    useRepairTournamentBestOfMutation: mutation,
    useReportTournamentMatchResultMutation: mutation,
    useResumeTournamentMutation: mutation,
    useShuffleTournamentSeedsMutation: mutation,
    useStartTournamentMutation: mutation,
    useTournamentDetailQuery: () => ({
      data: detailState.detail,
      error: null,
      isLoading: false,
      isFetching: false,
      refetch,
    }),
    useUpdateTournamentParticipantSeedMutation: mutation,
  };
});
vi.mock('../components/tournaments/TournamentDiagnostics', () => ({
  default: () => <section aria-label="Tournament diagnostics fixture">Diagnostics</section>,
}));
vi.mock('../components/tournaments/TournamentInvitationRoster', () => ({ default: () => null }));
vi.mock('../components/tournaments/TournamentOperations', () => ({
  default: () => <section aria-label="Tournament operations fixture">Operations</section>,
}));
vi.mock('../components/tournaments/TournamentQualification', () => ({ default: () => null }));
vi.mock('../hooks/useRBAC', () => ({
  useRBAC: () => ({ canPerform: () => true }),
}));
vi.mock('../lib/nakama', () => ({ default: { rpc: vi.fn() } }));
vi.mock('./TournamentSetupPage', () => ({ TournamentSetup: () => null }));

function fixture(revision: number): TournamentDetail {
  return tournamentDetailSchema.parse({
    tournament: {
      id: 'tournament-one',
      revision,
      name: 'Lifecycle tournament',
      format: 'single_elimination',
      bracketSize: 8,
      minMmr: 0,
      maxMmr: 10000,
      questionCount: 5,
      participantCount: 0,
      registrationStart: '2026-10-24T10:00:00Z',
      registrationEnd: '2026-10-24T11:00:00Z',
      tournamentStart: '2026-10-24T12:00:00Z',
      status: 'in_progress',
      operationsEnabled: true,
    },
    participants: [],
    matches: [],
    isRegistered: false,
    userParticipant: null,
  });
}

function page() {
  return (
    <StrictMode>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/tournaments/tournament-one']}>
          <Routes>
            <Route path="/tournaments/:id" element={<TournamentDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  );
}

beforeEach(() => {
  detailState.detail = fixture(1);
  refetch.mockReset();
});

it('keeps one operations and diagnostics subtree through repeated detail refreshes', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const view = render(page());

  for (let revision = 2; revision <= 5; revision += 1) {
    act(() => {
      detailState.detail = fixture(revision);
      view.rerender(page());
    });
    expect(screen.getAllByLabelText('Tournament operations fixture')).toHaveLength(1);
    expect(screen.getAllByLabelText('Tournament diagnostics fixture')).toHaveLength(1);
  }

  const duplicateKeyLogs = errors.mock.calls
    .flat()
    .map(String)
    .filter(message => message.includes('same key'));
  expect(duplicateKeyLogs).toEqual([]);
});
