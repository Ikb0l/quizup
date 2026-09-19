import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import ReportDetailPage from './ReportDetailPage';
import { reportDetailSchema } from '../domains/reports/contracts';
const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../domains/reports/api', () => ({ useReportQuery: () => mocks.query(), useReviewReportMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: () => ({ capabilities: ['reports.review'] }) }));
it('validates community reports, preserves immutable plaintext evidence and routes to comment moderation', () => {
  const report = reportDetailSchema.parse({ id: 'report-1', kind: 'community_comment', reasonCode: 'spam', reasonLabels: { en: 'Spam', uz: 'Spam' }, note: '', status: 'pending', outcome: '', subject: 'Reported comment', createdAt: '2026-09-19T01:00:00Z', updatedAt: '2026-09-19T01:00:00Z', matchId: null, questionNumber: null, internalNote: '', version: 1, reporterId: null, targetUserId: null, reviewedBy: null,
    context: { schemaVersion: 1, reporter: { userId: 'reporter', username: '', displayName: 'Reporter' }, community: { postId: 'post-1', commentId: 'comment-1', topicName: 'Science', title: 'Original title', body: '<img src=x onerror=alert(1)>', revision: 7, authorId: 'author-1', authorName: 'Original author' } } });
  mocks.query.mockReturnValue({ data: report, refetch: vi.fn() });
  const view = render(<MemoryRouter><ReportDetailPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Original community evidence' })).toBeTruthy();
  expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
  expect(view.container.querySelector('img')).toBeNull();
  expect(screen.getByRole('link', { name: 'Open community moderation' }).getAttribute('href')).toBe('/community/comment/comment-1');
  expect(screen.getByRole('link', { name: 'Open parent post' }).getAttribute('href')).toBe('/community/post/post-1');
  expect(screen.getByRole('button', { name: 'Save review' })).toBeTruthy();
});

it('accepts null commentId for a post report snapshot', () => {
  const context = reportDetailSchema.shape.context.parse({ schemaVersion: 1, reporter: { userId: 'reporter', username: '', displayName: 'Reporter' }, community: { postId: 'post-1', commentId: null, topicName: 'Science', title: 'Title', body: 'Evidence', revision: 1, authorId: null, authorName: 'Deleted author' } });
  expect(context.community?.commentId).toBeNull();
});
