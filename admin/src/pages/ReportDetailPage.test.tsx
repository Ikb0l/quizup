import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ReportReviewForm } from './ReportDetailPage';
import type { ReportDetail } from '../domains/reports/contracts';

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../domains/reports/api', () => ({ useReviewReportMutation: () => ({ mutateAsync: mocks.save, isPending: false }), useReportQuery: vi.fn() }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: () => ({ capabilities: ['reports.review'] }) }));
const report = { id: 'report', version: 1, status: 'pending', outcome: '', internalNote: '' } as ReportDetail;
beforeEach(() => { mocks.save.mockReset(); });

it('preserves a draft when another review arrives and requires explicitly loading that decision', () => {
  const view = render(<ReportReviewForm report={report} />);
  fireEvent.change(screen.getByLabelText('Internal note'), { target: { value: 'My unsaved investigation' } });
  view.rerender(<ReportReviewForm report={{ ...report, version: 2, status: 'reviewing', internalNote: 'Another moderator' }} />);
  expect((screen.getByLabelText('Internal note') as HTMLTextAreaElement).value).toBe('My unsaved investigation');
  fireEvent.click(screen.getByRole('button', { name: 'Load latest review' }));
  expect((screen.getByLabelText('Internal note') as HTMLTextAreaElement).value).toBe('Another moderator');
});

it('keeps a failed decision editable, prevents duplicate sends and retries the same observed version', async () => {
  let reject!: (error: Error) => void;
  mocks.save.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  const view = render(<ReportReviewForm report={report} />);
  fireEvent.change(screen.getByLabelText('Review status'), { target: { value: 'resolved' } });
  fireEvent.change(screen.getByLabelText('Outcome visible to the reporter'), { target: { value: 'corrected' } });
  fireEvent.change(screen.getByLabelText('Internal note'), { target: { value: 'Checked the original source' } });
  const form = view.container.querySelector('form')!;
  fireEvent.submit(form); fireEvent.submit(form);
  expect(mocks.save).toHaveBeenCalledTimes(1);
  reject(new Error('Database unavailable'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('temporarily unavailable'));
  expect((screen.getByLabelText('Internal note') as HTMLTextAreaElement).value).toBe('Checked the original source');
  mocks.save.mockResolvedValueOnce({ ...report, version: 2, status: 'resolved', outcome: 'corrected', internalNote: 'Checked the original source' });
  fireEvent.submit(form);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Review saved.'));
  expect(mocks.save.mock.calls[1][0]).toEqual({ id: 'report', version: 1, status: 'resolved', outcome: 'corrected', internalNote: 'Checked the original source' });
});
