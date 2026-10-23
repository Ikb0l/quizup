import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CompetitionRemoval from './CompetitionRemoval';
import { MemoryRouter } from 'react-router-dom';
const { rpc, permission, account, notify } = vi.hoisted(() => ({ rpc: vi.fn(), permission: { isSuperAdmin: true }, account: { admin: { userId: 'admin-one' } }, notify: vi.fn() }));
vi.mock('../lib/rpc', () => ({ default: rpc }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => permission }));
vi.mock('../lib/toast', () => ({ toastSuccess: notify }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: Object.assign((select: (state: typeof account) => unknown) => select(account), { getState: () => account }) }));
beforeEach(() => { vi.clearAllMocks(); permission.isSuperAdmin = true; account.admin.userId = 'admin-one'; });
afterEach(() => { vi.restoreAllMocks(); onlineManager.setOnline(true); });
function impact(extra = {}) { return { previewId: 'preview', expiresAtMs: Date.now() + 60000, kind: 'season', mode: 'delete', entityId: 'one', name: 'My season', state: 'draft', allowed: true, played: false, participants: 0, retainedMatches: 0, counts: {}, blockers: [], effects: ['Accounting is retained.'], ...extra }; }
function open() { const removed = vi.fn(); render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter><CompetitionRemoval kind="season" entityId="one" onRemoved={removed}/></MemoryRouter></QueryClientProvider>); return removed; }
function confirm() {
  fireEvent.change(screen.getByLabelText(/Type the exact name/), { target: { value: 'My season' } });
  fireEvent.change(screen.getByLabelText('Reason for removal'), { target: { value: 'Created the wrong season' } });
  fireEvent.click(screen.getByRole('checkbox'));
}
function reusable() {
  const removed = vi.fn(), client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const tree = (id: string) => <QueryClientProvider client={client}><MemoryRouter><CompetitionRemoval kind="season" entityId={id} onRemoved={removed}/></MemoryRouter></QueryClientProvider>;
  const view = render(tree('one'));
  return { removed, client, change: (id: string) => view.rerender(tree(id)) };
}
it('keeps removal discoverable with the permission reason and no unauthorized preview call', () => {
  permission.isSuperAdmin = false; open();
  expect((screen.getByRole('button', { name: 'Review removal…' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('A super administrator must review and confirm this action.')).toBeTruthy();
  expect(rpc).not.toHaveBeenCalled();
});
it('requires exact name, reason and explicit retained-effects acknowledgment before mutation', async () => {
  rpc.mockResolvedValueOnce(impact()).mockResolvedValueOnce({ success: true, mode: 'delete', entityId: 'one', receiptId: 'receipt', retainedMatches: 0 });
  const removed = open(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  const submit = await screen.findByRole('button', { name: 'Permanently delete' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Type the exact name/), { target: { value: 'My season' } });
  fireEvent.change(screen.getByLabelText('Reason for removal'), { target: { value: 'Created the wrong season' } });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(submit);
  await waitFor(() => expect(rpc).toHaveBeenLastCalledWith('admin_remove_competition', { previewId: 'preview', confirmName: 'My season', reason: 'Created the wrong season' }, expect.anything()));
  await waitFor(() => expect(removed).toHaveBeenCalledOnce());
});
it('shows dependency blockers without offering a destructive submit', async () => {
  rpc.mockResolvedValue(impact({ allowed: false, blockers: ['Players own season rewards. Use reviewed outcome correction.'] }));
  open(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  expect(await screen.findByText('Removal is currently blocked')).toBeTruthy();
  expect(screen.getByText('Players own season rewards. Use reviewed outcome correction.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Permanently delete' })).toBeNull();
});
it('distinguishes played-season removal from permanent erasure', async () => {
  rpc.mockResolvedValue(impact({ mode: 'remove_from_app', state: 'cancelled', played: true, retainedMatches: 4 }));
  open(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  expect(await screen.findByText('Remove from app · history retained')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove from app' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Permanently delete' })).toBeNull();
  expect(screen.getByText(/this removes the season from the app while keeping its accounting evidence/)).toBeTruthy();
});
it('requires a fresh review when account or event changes, even with the same event name', async () => {
  rpc.mockImplementation((_name, request) => Promise.resolve(impact({ entityId: request.entityId, previewId: account.admin.userId + request.entityId })));
  const view = reusable(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  await screen.findByRole('checkbox'); confirm();
  view.change('two');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  expect(((await screen.findByRole('checkbox')) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText(/Type the exact name/) as HTMLInputElement).value).toBe('');
  confirm(); account.admin.userId = 'admin-two'; view.change('two');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  expect(((await screen.findByRole('checkbox')) as HTMLInputElement).checked).toBe(false);
  expect(rpc).toHaveBeenCalledTimes(3);
});
it('ignores a completed request after navigation instead of closing or navigating the new event', async () => {
  let resolve!: (value: unknown) => void;
  rpc.mockResolvedValueOnce(impact()).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = reusable(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  await screen.findByRole('checkbox'); confirm(); fireEvent.click(screen.getByRole('button', { name: 'Permanently delete' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2)); view.change('two');
  await act(async () => { resolve({ success: true, mode: 'delete', entityId: 'one', receiptId: 'receipt', retainedMatches: 0 }); });
  expect(view.removed).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
});
it('keeps reconnect from replacing the token and requires new acknowledgment for an explicitly refreshed token', async () => {
  rpc.mockResolvedValueOnce(impact()).mockResolvedValueOnce(impact({ previewId: 'fresh-review' }));
  const view = reusable(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  await screen.findByRole('checkbox'); confirm();
  await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
  expect(rpc).toHaveBeenCalledTimes(1);
  await act(async () => { await view.client.invalidateQueries({ queryKey: ['admin', 'competition-removal-preview'] }); });
  await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false));
  expect((screen.getByRole('button', { name: 'Permanently delete' }) as HTMLButtonElement).disabled).toBe(true);
});
it.each(['Network response lost', 'Network changed', 'Session expired'])('uses server time and recovers %s with the exact request after review expiry', async error => {
  let tick!: () => void;
  vi.spyOn(window, 'setInterval').mockImplementation(callback => { tick = callback as () => void; return 12345 as unknown as ReturnType<typeof window.setInterval>; });
  const monotonic = vi.spyOn(performance, 'now').mockReturnValue(100);
  rpc.mockResolvedValueOnce(impact({ serverNowMs: 1000, expiresAtMs: 11000 }))
    .mockRejectedValueOnce(new Error(error))
    .mockResolvedValueOnce({ success: true, mode: 'delete', entityId: 'one', receiptId: 'receipt', retainedMatches: 0 });
  const removed = open(); fireEvent.click(screen.getByRole('button', { name: 'Review removal…' }));
  await screen.findByRole('checkbox'); confirm();
  expect((screen.getByRole('button', { name: 'Permanently delete' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Permanently delete' }));
  const retry = await screen.findByRole('button', { name: 'Retry confirmed request' });
  monotonic.mockReturnValue(20000); act(() => tick());
  expect((screen.getByLabelText('Reason for removal') as HTMLTextAreaElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Refresh impact' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(retry);
  await waitFor(() => expect(removed).toHaveBeenCalledOnce());
  expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls.filter(call => call[0] === 'admin_preview_competition_removal')).toHaveLength(1);
});
