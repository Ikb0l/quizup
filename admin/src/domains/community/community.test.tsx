import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionForm } from './ActionForm';
import { Detail } from './Detail';
import { Queue } from './Queue';
import { Restrictions } from './Restrictions';
import { Policy } from './Policy';
import { hasPendingEdit, moderationDecisions, queueFilters, type CommunityDetail, type CommunityItem, type CommunityPolicy } from './contracts';
import { getCapabilitiesForRole } from '../../lib/permissions';
const mocks = vi.hoisted(() => ({ write: vi.fn(), read: vi.fn(), reload: vi.fn(), capabilities: new Set<string>() }));
vi.mock('./api', () => ({ useCommunityWrite: () => ({ mutateAsync: mocks.write, isPending: false }), useCommunityRead: (...args: unknown[]) => mocks.read(...args) }));
vi.mock('../../hooks/useRBAC', () => ({ useRBAC: () => ({ can: (capability: string) => mocks.capabilities.has(capability) }) }));
const item: CommunityItem = { images: [], publishedImages: [], id: 'post-1', contentType: 'post', topicId: 'topic-1', topicName: 'Science', authorId: 'author-1', author: { userId: 'author-1', displayName: 'Ada', avatarUrl: '' }, title: 'New proposed title', body: '<script>unsafe()</script>', language: 'en', status: 'published', revision: 4, createdAt: '2026-09-19T01:00:00Z', editedAt: null, pinned: false, locked: false, moderationReason: null, hasPendingRevision: true, publishedTitle: 'Original title', publishedBody: 'Original published body' };
const detail: CommunityDetail = { item, revisions: [{ images: [], revision: 1, title: 'Original title', body: 'Original published body', language: 'en', createdAt: item.createdAt }], audit: [], reports: [] };
const limits = { postLength: 4000, titleLength: 120, commentLength: 1000, trustAgeHours: 24, trustMatches: 3, postsPerTenMinutes: 3, postsPerDay: 20, untrustedPostsPerDay: 3, commentsPerMinute: 5, commentsPerDay: 100, untrustedCommentsPerDay: 10, reactionsPerMinute: 20, reportsPerDay: 10 };
const policy: CommunityPolicy = { enabled: false, writeEnabled: false, revision: 1, limits, topics: [] };
const draft = { operation: 'moderate' as const, targetType: 'post' as const, targetId: item.id, expectedRevision: 4, decision: 'approve' as const };
beforeEach(() => {
  mocks.write.mockReset(); mocks.read.mockReset(); mocks.reload.mockReset(); mocks.capabilities = new Set(['community.view', 'community.moderate', 'community.configure']);
  mocks.reload.mockResolvedValue({ data: detail });
});
describe('permissions and queue semantics', () => {
  it('gives base moderators view and moderation while reserving policy and restrictions', () => {
    expect(getCapabilitiesForRole('admin')).toEqual(expect.arrayContaining(['community.view', 'community.moderate']));
    expect(getCapabilitiesForRole('admin')).not.toEqual(expect.arrayContaining(['community.configure']));
    expect(getCapabilitiesForRole('admin')).not.toEqual(expect.arrayContaining(['community.restrict']));
    expect(getCapabilitiesForRole('super_admin')).toEqual(expect.arrayContaining(['community.configure', 'community.restrict']));
  });
  it('validates status/type filters and preserves independent topic, author and search', () => {
    expect(queueFilters(new URLSearchParams('status=invalid&type=evil'))).toEqual({ view: 'queue', status: 'pending' });
    expect(queueFilters(new URLSearchParams('status=all&type=comment&topic=t1&author=a1&search=gravity'))).toEqual({ view: 'queue', status: 'all', targetType: 'comment', topicId: 't1', userId: 'a1', search: 'gravity' });
    expect(queueFilters(new URLSearchParams({ search: 'x'.repeat(400) })).search).toHaveLength(200);
  });
  it('offers edit review independently of published status and does not restore author-deleted content', () => {
    expect(hasPendingEdit({ ...item, status: 'pending', publishedBody: null })).toBe(false);
    expect(hasPendingEdit(item)).toBe(true);
    expect(moderationDecisions(item)).toEqual(['approve', 'reject', 'remove']);
    expect(moderationDecisions({ ...item, hasPendingRevision: false })).toEqual(['remove']);
    expect(moderationDecisions({ ...item, status: 'deleted' })).toEqual([]);
    expect(moderationDecisions({ ...item, status: 'removed', hasPendingRevision: false })).toEqual(['restore']);
  });
  it('displays pending edits, retains queue filters and uses bounded next-page requests', () => {
    mocks.read.mockImplementation(request => request.view === 'policy' ? { data: policy } : { data: { items: [item], nextCursor: 'cursor-2' }, refetch: mocks.reload });
    render(<MemoryRouter initialEntries={['/community?status=published&type=post&topic=topic-1']}><Queue /></MemoryRouter>);
    expect(screen.getByText('Pending edit')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Ada/ }).getAttribute('href')).toBe('/community/post/post-1');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ view: 'queue', status: 'published', targetType: 'post', topicId: 'topic-1', cursor: 'cursor-2', limit: 25 }), expect.anything());
    fireEvent.change(screen.getByLabelText('Content status'), { target: { value: 'removed' } });
    expect(mocks.read).toHaveBeenLastCalledWith(expect.objectContaining({ view: 'queue', status: 'removed', limit: 25 }), expect.anything());
    expect(mocks.read.mock.calls.at(-1)?.[0].cursor).toBeUndefined();
  });
});
describe('review evidence and guarded writes', () => {
  it('keeps published evidence separate and renders hostile user content as plaintext', () => {
    mocks.read.mockReturnValue({ data: detail, refetch: mocks.reload });
    const view = render(<MemoryRouter><Detail targetType="post" targetId="post-1" /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Pending edit — proposed content' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Currently published version' })).toBeTruthy();
    expect(screen.getByText('<script>unsafe()</script>')).toBeTruthy();
    expect(view.container.querySelector('script')).toBeNull();
  });
  it('does not render mutation controls without independent moderation capability', () => {
    mocks.capabilities = new Set(['community.view']); mocks.read.mockReturnValue({ data: detail, refetch: mocks.reload });
    render(<MemoryRouter><Detail targetType="post" targetId="post-1" /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pin post' })).toBeNull();
  });
  it('requires review of an externally updated revision before allowing moderation', () => {
    mocks.read.mockReturnValue({ data: detail, refetch: mocks.reload });
    const view = render(<MemoryRouter><Detail targetType="post" targetId="post-1" /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Reason for approve'), { target: { value: 'Checked and appropriate' } });
    mocks.read.mockReturnValue({ data: { ...detail, item: { ...item, revision: 5 } }, refetch: mocks.reload });
    view.rerender(<MemoryRouter><Detail targetType="post" targetId="post-1" /></MemoryRouter>);
    expect(screen.getByRole('alert').textContent).toContain('A newer content revision');
    expect(screen.getByRole('button', { name: 'Approve' }).closest('fieldset')?.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Use latest content revision' }));
    expect(screen.getByRole('button', { name: 'Approve' }).closest('fieldset')?.disabled).toBe(false);
  });
  it('retains the identical request ID after uncertain failure and blocks duplicate submission', async () => {
    let reject!: (error: Error) => void;
    mocks.write.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const view = render(<ActionForm draft={draft} label="Approve" allowed reload={mocks.reload} />);
    fireEvent.change(screen.getByLabelText('Reason for approve'), { target: { value: 'Reviewed the source' } });
    fireEvent.submit(view.container.querySelector('form')!); fireEvent.submit(view.container.querySelector('form')!);
    expect(mocks.write).toHaveBeenCalledTimes(1);
    reject(new Error('Network response lost'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Connection interrupted. Refresh to check the current status.'));
    mocks.write.mockResolvedValueOnce({ success: true, revision: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Retry approve' }));
    await waitFor(() => expect(screen.getByText('Change saved.')).toBeTruthy());
    expect(mocks.write.mock.calls[1][0]).toEqual(mocks.write.mock.calls[0][0]);
    expect(mocks.write.mock.calls[0][0]).toMatchObject({ expectedRevision: 4, requestId: expect.any(String), reason: 'Reviewed the source' });
  });
  it('stops stale retries until a successful reload and retains the reason', async () => {
    mocks.write.mockRejectedValueOnce(new Error('rpc: COMMUNITY_STALE')); mocks.reload.mockResolvedValueOnce(undefined);
    const view = render(<ActionForm draft={draft} label="Approve" allowed reload={mocks.reload} />);
    fireEvent.change(screen.getByLabelText('Reason for approve'), { target: { value: 'Reviewed the source' } });
    fireEvent.submit(view.container.querySelector('form')!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('This record changed'));
    fireEvent.submit(view.container.querySelector('form')!); expect(mocks.write).toHaveBeenCalledTimes(1);
    view.rerender(<ActionForm draft={{ ...draft, expectedRevision: 5 }} label="Approve" allowed reload={mocks.reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest version' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect((screen.getByLabelText('Reason for approve') as HTMLTextAreaElement).value).toBe('Reviewed the source');
    mocks.write.mockResolvedValueOnce({ success: true, revision: 6 }); fireEvent.submit(view.container.querySelector('form')!);
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));
    expect(mocks.write.mock.calls[1][0].expectedRevision).toBe(5);
    expect(mocks.write.mock.calls[1][0].requestId).not.toBe(mocks.write.mock.calls[0][0].requestId);
  });
  it('keeps a stale mutation blocked when fetching the latest record also fails', async () => {
    mocks.write.mockRejectedValueOnce(new Error('COMMUNITY_STALE')); mocks.reload.mockRejectedValueOnce(new Error('Offline'));
    const view = render(<ActionForm draft={draft} label="Approve" allowed reload={mocks.reload} />);
    fireEvent.change(screen.getByLabelText('Reason for approve'), { target: { value: 'Reviewed the source' } });
    fireEvent.submit(view.container.querySelector('form')!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('This record changed'));
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest version' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Connection interrupted. Refresh to check the current status.'));
    fireEvent.submit(view.container.querySelector('form')!);
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('requires restriction capability and preserves existing expiry when editing a policy', () => {
    const account = { userId: 'author-1', author: item.author, restricted: true, expiresAt: '2099-09-19T15:00:00Z', reason: 'Repeated spam', trustOverride: null, revision: 3 };
    mocks.read.mockReturnValue({ data: { items: [account], nextCursor: null }, refetch: mocks.reload });
    const view = render(<MemoryRouter><Restrictions /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Lift restriction' })).toBeNull();
    mocks.capabilities.add('community.restrict'); view.rerender(<MemoryRouter><Restrictions /></MemoryRouter>);
    expect((screen.getByLabelText('Expiry (local time; leave blank for indefinite)') as HTMLInputElement).value).not.toBe('');
    expect(screen.getByRole('button', { name: 'Lift restriction' })).toBeTruthy();
    mocks.read.mockReturnValue({ data: { items: [{ ...account, revision: 4, trustOverride: true }], nextCursor: null }, refetch: mocks.reload });
    view.rerender(<MemoryRouter><Restrictions /></MemoryRouter>);
    expect(screen.getByRole('alert').textContent).toContain('Account policy changed');
    expect(screen.getByRole('button', { name: 'Lift restriction' }).closest('fieldset')?.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Load latest account policy' }));
    expect((screen.getByLabelText('Trust policy') as HTMLSelectElement).value).toBe('trusted');
  });
  it('preserves policy drafts and explicitly adopts newer settings', () => {
    mocks.read.mockReturnValue({ data: policy, refetch: mocks.reload });
    const view = render(<Policy />);
    fireEvent.change(screen.getByLabelText(/Post body character limit/), { target: { value: '3333' } });
    mocks.read.mockReturnValue({ data: { ...policy, revision: 2, limits: { ...limits, postLength: 2222 } }, refetch: mocks.reload });
    view.rerender(<Policy />);
    expect((screen.getByLabelText(/Post body character limit/) as HTMLInputElement).value).toBe('3333');
    fireEvent.click(screen.getByRole('button', { name: 'Load latest policy' }));
    expect((screen.getByLabelText(/Post body character limit/) as HTMLInputElement).value).toBe('2222');
  });
});
