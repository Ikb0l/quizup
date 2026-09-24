import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import JobsPage from './JobsPage';

const { control, confirm, jobs } = vi.hoisted(() => ({ control: vi.fn(), confirm: vi.fn(), jobs: [
  { id: 'job-one', triggerType: 'scheduled', status: 'scheduled', scheduleState: 'active', revision: 0,
    categoryKey: 'grammar', nextRunAt: null, lastAttemptAt: null, updatedAt: '', stats: {}, errorSummary: '' },
  { id: 'job-two', triggerType: 'scheduled', status: 'scheduled', scheduleState: 'active', revision: 0,
    categoryKey: 'grammar', nextRunAt: null, lastAttemptAt: null, updatedAt: '', stats: {}, errorSummary: '' },
] }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: (selector: (state: unknown) => unknown) =>
  selector({ admin: { userId: 'admin-one' } }) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => true }) }));
vi.mock('../lib/confirm', () => ({ confirmAction: confirm }));
vi.mock('../lib/toast', () => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('../domains/aiQuestions/api', () => ({ controlAiSchedule: control }));
vi.mock('../domains/jobs/api', () => ({
  useJobsSnapshot: () => ({ data: { summary: { activeJobs: 0, failedJobs: 0, queuedJobs: 2 },
    warnings: [], recentJobs: [], aiJobs: jobs, rankedReset: null, canViewRankedReset: false },
    isLoading: false, error: null, isFetching: false, refetch: vi.fn().mockResolvedValue({}) }),
  useContinueRankedResetMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useStartRankedResetMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

beforeEach(() => { localStorage.clear(); control.mockReset(); confirm.mockReset().mockResolvedValue(true); });

it('keeps an uncertain per-schedule operation ID and retries it without touching the other schedule', async () => {
  control.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({ success: true });
  render(<MemoryRouter><JobsPage /></MemoryRouter>);
  fireEvent.click(screen.getAllByRole('button', { name: 'Pause' })[0]);
  await waitFor(() => expect(control).toHaveBeenCalledTimes(1));
  const first = control.mock.calls[0][0];
  expect(first.jobId).toBe('job-one');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry pause' })).toBeTruthy());
  expect(screen.getAllByRole('button', { name: 'Pause' })).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem('admin:ai-control:admin-one:job-one') || '{}')).toEqual(first);
  fireEvent.click(screen.getByRole('button', { name: 'Retry pause' }));
  await waitFor(() => expect(control).toHaveBeenCalledTimes(2));
  expect(control.mock.calls[1][0]).toEqual(first);
  await waitFor(() => expect(localStorage.getItem('admin:ai-control:admin-one:job-one')).toBeNull());
});
