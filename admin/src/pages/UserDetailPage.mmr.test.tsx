import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import UserDetailPage from './UserDetailPage';

const { repair, adjust } = vi.hoisted(() => ({ repair: vi.fn(), adjust: vi.fn() }));
vi.mock('../domains/users/RankedConductPanel', () => ({ RankedConductPanel: () => null }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ canPerform: () => true }) }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({ categories: [] }) }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: (selector: (state: unknown) => unknown) => selector({ admin: { userId: 'admin-one' } }) }));
vi.mock('../lib/toast', () => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('../domains/users/api', () => ({
  repairUserMmrProjection: repair,
  useUpdateUserMmrMutation: () => ({ mutateAsync: adjust, isPending: false }),
  useBanUserMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUnbanUserMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUserDetailQuery: () => ({
    data: { user: { userId: 'player-one', displayName: 'Player', username: 'player', mmr: 1700,
      peakMmr: 1700, gamesPlayed: 0, wins: 0, losses: 0, winRate: 0, bestStreak: 0,
      rankTier: 'silver', totalScore: 0, averageScore: 0, isBanned: false,
      categoryStats: {}, recentMatches: [], mmrHistory: [], banHistory: [] } },
    error: null, isLoading: false, refetch: vi.fn().mockResolvedValue({}),
  }),
}));

beforeEach(() => { localStorage.clear(); repair.mockReset(); adjust.mockReset(); });

it('restores a pending MMR projection after reload and repairs it without a new adjustment', async () => {
  localStorage.setItem('admin:mmr-projection:admin-one:player-one', 'operation-one');
  repair.mockResolvedValue({ success: true, projectionPending: false });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText(/MMR adjustment outcome or reporting needs verification/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Adjust MMR' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Repair reporting' }));
  await waitFor(() => expect(repair).toHaveBeenCalledWith('player-one', 'operation-one'));
  await waitFor(() => expect(screen.queryByText(/MMR adjustment outcome or reporting needs verification/)).toBeNull());
  expect(localStorage.getItem('admin:mmr-projection:admin-one:player-one')).toBeNull();
});

it('persists an uncertain adjustment before the RPC and retries the identical operation after reload', async () => {
  adjust.mockRejectedValueOnce(new Error('network lost')).mockResolvedValueOnce({ success: true, projectionPending: false });
  const renderPage = () => render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);
  const view = renderPage();
  fireEvent.click(screen.getByRole('button', { name: 'Adjust MMR' }));
  fireEvent.change(screen.getByPlaceholderText('New MMR value'), { target: { value: '1750' } });
  fireEvent.change(screen.getByPlaceholderText("Why are you adjusting this user's MMR?"), { target: { value: 'Correction' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(adjust).toHaveBeenCalledTimes(1));
  const first = adjust.mock.calls[0][0];
  expect(JSON.parse(localStorage.getItem('admin:mmr-projection:admin-one:player-one') || '{}')).toEqual({
    id: first.operationId, newMmr: 1750, reason: 'Correction',
  });
  view.unmount();
  renderPage();
  expect(await screen.findByRole('button', { name: 'Retry same adjustment' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry same adjustment' }));
  await waitFor(() => expect(adjust).toHaveBeenCalledTimes(2));
  expect(adjust.mock.calls[1][0]).toEqual(first);
  await waitFor(() => expect(localStorage.getItem('admin:mmr-projection:admin-one:player-one')).toBeNull());
});


it('allows correcting a durably rejected adjustment without leaving a pending lock', async () => {
  adjust.mockRejectedValueOnce(new Error('ADMIN_MMR_REJECTED: MMR adjustment cannot exceed 1000'))
    .mockResolvedValueOnce({ success: true, projectionPending: false });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Adjust MMR' }));
  fireEvent.change(screen.getByPlaceholderText('New MMR value'), { target: { value: '4000' } });
  fireEvent.change(screen.getByPlaceholderText("Why are you adjusting this user's MMR?"), { target: { value: 'Correction' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(adjust).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(localStorage.getItem('admin:mmr-projection:admin-one:player-one')).toBeNull());
  fireEvent.change(screen.getByPlaceholderText('New MMR value'), { target: { value: '1750' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(adjust).toHaveBeenCalledTimes(2));
  expect(adjust.mock.calls[1][0].operationId).not.toBe(adjust.mock.calls[0][0].operationId);
  expect(adjust.mock.calls[1][0].newMmr).toBe(1750);
});
