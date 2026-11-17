import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import UserDetailPage from './UserDetailPage';

const { repair, adjust, topicRepair, topicAdjust, toastError } = vi.hoisted(() => ({
  repair: vi.fn(),
  adjust: vi.fn(),
  topicRepair: vi.fn(),
  topicAdjust: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock('../domains/users/RankedConductPanel', () => ({ RankedConductPanel: () => null }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ canPerform: () => true }) }));
vi.mock('../hooks/useCategories', () => ({
  useCategories: () => ({ categories: [{
    id: '33333333-3333-4333-8333-333333333333',
    categoryKey: 'english_grammar',
    name: 'English Grammar',
    isActive: true,
    selectableAsTopic: true,
    effectiveRatingPolicy: 'topic',
  }, {
    id: '44444444-4444-4444-8444-444444444444',
    categoryKey: 'els30',
    name: 'ELS 30',
    isActive: true,
    selectableAsTopic: true,
    effectiveRatingPolicy: 'topic',
  }] }),
}));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: (selector: (state: unknown) => unknown) => selector({ admin: { userId: 'admin-one' } }) }));
vi.mock('../lib/toast', () => ({ toastError, toastSuccess: vi.fn() }));
vi.mock('../domains/users/api', () => ({
  repairUserMmrProjection: repair,
  repairUserTopicMmrProjection: topicRepair,
  useUpdateUserMmrMutation: () => ({ mutateAsync: adjust, isPending: false }),
  useUpdateUserTopicMmrMutation: () => ({ mutateAsync: topicAdjust, isPending: false }),
  useBanUserMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUnbanUserMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUserDetailQuery: () => ({
    data: { user: { userId: 'player-one', displayName: 'Player', username: 'player', mmr: 1700,
      peakMmr: 1700, gamesPlayed: 0, wins: 0, losses: 0, winRate: 0, bestStreak: 0,
      rankTier: 'silver', totalScore: 0, averageScore: 0, isBanned: false,
      categoryStats: { english_grammar: { mmr: 1250, gamesPlayed: 4, wins: 2 } },
      recentMatches: [], mmrHistory: [], banHistory: [] } },
    error: null, isLoading: false, refetch: vi.fn().mockResolvedValue({}),
  }),
}));

beforeEach(() => {
  localStorage.clear();
  repair.mockReset();
  adjust.mockReset();
  topicRepair.mockReset();
  topicAdjust.mockReset();
  toastError.mockReset();
});

it('restores a pending MMR projection after reload and repairs it without a new adjustment', async () => {
  localStorage.setItem('admin:mmr-projection:admin-one:player-one', 'operation-one');
  repair.mockResolvedValue({ success: true, projectionPending: false });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText(/MMR adjustment outcome or reporting needs verification/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Adjust global MMR' }).hasAttribute('disabled')).toBe(true);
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
  fireEvent.click(screen.getByRole('button', { name: 'Adjust global MMR' }));
  fireEvent.change(screen.getByPlaceholderText('New MMR value'), { target: { value: '1750' } });
  fireEvent.change(screen.getByPlaceholderText("Why are you adjusting this user's MMR?"), { target: { value: 'Correction' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(adjust).toHaveBeenCalledTimes(1));
  const first = adjust.mock.calls[0][0];
  expect(JSON.parse(localStorage.getItem('admin:mmr-projection:admin-one:player-one') || '{}')).toEqual({
    id: first.operationId, scope: 'global', newMmr: 1750, reason: 'Correction',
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
  fireEvent.click(screen.getByRole('button', { name: 'Adjust global MMR' }));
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

it('adjusts a topic with a stable operation and leaves global adjustment untouched', async () => {
  topicAdjust.mockResolvedValue({ success: true, projectionPending: false, ratingScope: 'topic' });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);

  fireEvent.click(screen.getByRole('button', { name: 'Adjust topic MMR' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), {
    target: { value: '33333333-3333-4333-8333-333333333333' },
  });
  fireEvent.change(screen.getByPlaceholderText('New topic MMR value'), { target: { value: '1450' } });
  fireEvent.change(screen.getByPlaceholderText("Why are you changing this topic's MMR?"), {
    target: { value: 'Correct topic rating' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save topic MMR' }));

  await waitFor(() => expect(topicAdjust).toHaveBeenCalledTimes(1));
  expect(topicAdjust.mock.calls[0][0]).toMatchObject({
    userId: 'player-one',
    categoryId: '33333333-3333-4333-8333-333333333333',
    newMmr: 1450,
    reason: 'Correct topic rating',
    mode: 'adjust',
  });
  expect(topicAdjust.mock.calls[0][0].operationId).toBeTruthy();
  expect(adjust).not.toHaveBeenCalled();
  await waitFor(() => expect(localStorage.getItem('admin:mmr-projection:admin-one:player-one')).toBeNull());
});

it('explicitly initializes an unrated topic instead of treating it as an adjustment', async () => {
  topicAdjust.mockResolvedValue({
    success: true, projectionPending: false, ratingScope: 'topic', initialized: true,
  });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);

  fireEvent.click(screen.getByRole('button', { name: 'Adjust topic MMR' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), {
    target: { value: '44444444-4444-4444-8444-444444444444' },
  });
  fireEvent.change(screen.getByPlaceholderText('New topic MMR value'), { target: { value: '1650' } });
  fireEvent.change(screen.getByPlaceholderText("Why are you changing this topic's MMR?"), {
    target: { value: 'Start verified topic rating' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Initialize topic MMR' }));

  await waitFor(() => expect(topicAdjust).toHaveBeenCalledTimes(1));
  expect(topicAdjust.mock.calls[0][0]).toMatchObject({
    categoryId: '44444444-4444-4444-8444-444444444444',
    mode: 'initialize',
    newMmr: 1650,
  });
});

it('clears a durably rejected topic request so the topic can be corrected safely', async () => {
  topicAdjust.mockRejectedValueOnce(new Error(
    'ADMIN_TOPIC_MMR_REJECTED: This topic has no stored rating; initialize it first',
  ));
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);

  fireEvent.click(screen.getByRole('button', { name: 'Adjust topic MMR' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), {
    target: { value: '44444444-4444-4444-8444-444444444444' },
  });
  fireEvent.change(screen.getByPlaceholderText('New topic MMR value'), { target: { value: '1500' } });
  fireEvent.change(screen.getByPlaceholderText("Why are you changing this topic's MMR?"), {
    target: { value: 'Attempt with stale state' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Initialize topic MMR' }));

  await waitFor(() => expect(topicAdjust).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(localStorage.getItem('admin:mmr-projection:admin-one:player-one')).toBeNull());
  expect(toastError).toHaveBeenCalledWith('This topic has no stored rating; initialize it first');
});

it('repairs a pending topic projection through the topic RPC after reload', async () => {
  localStorage.setItem('admin:mmr-projection:admin-one:player-one', JSON.stringify({
    id: 'topic-operation',
    scope: 'topic',
    categoryId: '33333333-3333-4333-8333-333333333333',
    categoryKey: 'english_grammar',
    categoryName: 'English Grammar',
    newMmr: 1450,
    reason: 'Correct topic rating',
    mode: 'adjust',
  }));
  topicRepair.mockResolvedValue({ success: true, projectionPending: false });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);

  expect(await screen.findByText(/English Grammar MMR adjustment outcome/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Repair reporting' }));
  await waitFor(() => expect(topicRepair).toHaveBeenCalledWith('player-one', 'topic-operation'));
  expect(repair).not.toHaveBeenCalled();
  await waitFor(() => expect(localStorage.getItem('admin:mmr-projection:admin-one:player-one')).toBeNull());
});

it('retries the exact persisted topic operation after reload', async () => {
  localStorage.setItem('admin:mmr-projection:admin-one:player-one', JSON.stringify({
    id: 'topic-operation',
    scope: 'topic',
    categoryId: '33333333-3333-4333-8333-333333333333',
    categoryKey: 'english_grammar',
    categoryName: 'English Grammar',
    newMmr: 1450,
    reason: 'Correct topic rating',
    mode: 'adjust',
  }));
  topicAdjust.mockResolvedValue({ success: true, projectionPending: false });
  render(<MemoryRouter initialEntries={['/users/player-one']}><Routes>
    <Route path="/users/:id" element={<UserDetailPage />} />
  </Routes></MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Retry same adjustment' }));
  await waitFor(() => expect(topicAdjust).toHaveBeenCalledWith({
    userId: 'player-one',
    operationId: 'topic-operation',
    categoryId: '33333333-3333-4333-8333-333333333333',
    newMmr: 1450,
    reason: 'Correct topic rating',
    mode: 'adjust',
  }));
  expect(adjust).not.toHaveBeenCalled();
});
