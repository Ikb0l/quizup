import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FairPlayPage from './FairPlayPage';
import FairPlayDetailPage from './FairPlayDetailPage';
import { fairPlayFixture, reviewActor, reviewCase } from '../domains/fairPlay/fixture.test-support';
import { FAIR_PLAY_KEY } from '../domains/fairPlay/api';
import type { FairPlayDetail } from '../domains/fairPlay/contracts';

const { rpc, access } = vi.hoisted(() => ({ rpc: vi.fn(), access: {
  isAuthenticated: true, epoch: 0, admin: { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', capabilities: ['fair_play.view', 'fair_play.review', 'users.view', 'matches.view'] },
} }));
vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc, getAuthEpoch: () => access.epoch } }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: Object.assign((selector: (state: typeof access) => unknown) => selector(access), { getState: () => access }) }));
let detail: FairPlayDetail;
beforeEach(() => {
  sessionStorage.clear(); detail = fairPlayFixture();
  access.isAuthenticated = true; access.admin.userId = reviewActor;
  access.epoch = 0;
  access.admin.capabilities = ['fair_play.view', 'fair_play.review', 'users.view', 'matches.view'];
  rpc.mockReset().mockImplementation(async (name, input) => {
    if (name === 'admin_fair_play_get') return structuredClone(detail);
    if (name === 'admin_fair_play_list') return { items: [structuredClone(detail.case)], nextCursor: null, health: detail.health };
    if (name === 'admin_fair_play_review') {
      detail.case.revision++;
      if (input.action === 'claim') { detail.case.status = 'reviewing'; detail.case.assignedTo = reviewActor; }
      if (input.action === 'confirm' || input.action === 'clear') { detail.case.status = 'closed'; detail.case.resolution = input.action === 'clear' ? 'cleared' : 'confirmed'; }
      return { ok: true, detail: structuredClone(detail) };
    }
    throw new Error('Unexpected RPC ' + name);
  });
});
afterEach(cleanup);
function open(path = '/fair-play/' + reviewCase) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/fair-play" element={<FairPlayPage />} /><Route path="/fair-play/:id" element={<FairPlayDetailPage />} />
  </Routes></MemoryRouter></QueryClientProvider>);
  return { ...view, client };
}
async function enterReason() {
  fireEvent.change(await screen.findByLabelText('Reason or note'), { target: { value: 'Reviewed the full match evidence' } });
}
it('keeps list filters in case navigation and escapes untrusted names', async () => {
  detail.case.displayName = '<img src=x onerror=alert(1)>';
  open('/fair-play?status=monitoring');
  const name = await screen.findByText(detail.case.displayName);
  expect(name.querySelector('img')).toBeNull();
  expect(name.closest('a')?.getAttribute('href')).toBe('/fair-play/' + reviewCase + '?status=monitoring');
  expect(rpc).toHaveBeenCalledWith('admin_fair_play_list', { status: 'monitoring', limit: 20 });
});
it('shows immutable gains and encoded match links, and commits the inspected revisions', async () => {
  open(); await enterReason();
  expect(screen.getByRole('combobox', { name: 'Action' })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'Reason or note' })).toBeTruthy();
  expect(screen.getByText('+30')).toBeTruthy();
  expect(screen.getAllByRole('link').some(link => link.getAttribute('href') === '/matches/game%3Aone%2Fwith%20spaces')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await screen.findByText('Review saved.');
  const input = rpc.mock.calls.find(call => call[0] === 'admin_fair_play_review')![1];
  expect(input).toMatchObject({ id: reviewCase, action: 'claim', expectedRevision: 1, expectedEvidenceRevision: 1, reason: 'Reviewed the full match evidence' });
  expect(input.operationId).toMatch(/^[0-9a-f-]{36}$/);
});
it('retains one exact operation across a lost acknowledgement and a reload', async () => {
  let attempts = 0;
  rpc.mockImplementation(async name => {
    if (name === 'admin_fair_play_get') return structuredClone(detail);
    if (name === 'admin_fair_play_review' && ++attempts === 1) throw new Error('Response lost');
    return { ok: true, detail: { ...structuredClone(detail), case: { ...detail.case, revision: 2, status: 'reviewing', assignedTo: reviewActor } } };
  });
  const first = open(); await enterReason(); fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await screen.findByText(/save could not be confirmed/);
  expect(screen.getByLabelText<HTMLTextAreaElement>('Reason or note').disabled).toBe(true);
  first.unmount(); open();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry same request' }));
  await screen.findByText('Review saved.');
  const calls = rpc.mock.calls.filter(call => call[0] === 'admin_fair_play_review');
  expect(calls).toHaveLength(2); expect(calls[1][1]).toEqual(calls[0][1]);
  expect(sessionStorage.getItem(`admin:fair-play:operation:${reviewActor}:${reviewCase}`)).toBeNull();
});
it('blocks a finding when new evidence arrives until the reviewer adopts it', async () => {
  open(); await enterReason();
  detail.case.revision = 2; detail.case.evidenceRevision = 2; detail.evidence.revision = 2;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh evidence' }));
  await screen.findByText(/case or evidence changed/);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save review' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Use this evidence revision' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await screen.findByText('Review saved.');
  expect(rpc.mock.calls.find(call => call[0] === 'admin_fair_play_review')![1]).toMatchObject({ expectedRevision: 2, expectedEvidenceRevision: 2 });
});
it('recovers from a conflict without losing the reason or silently repeating a decision', async () => {
  rpc.mockImplementation(async name => {
    if (name === 'admin_fair_play_get') return structuredClone(detail);
    detail.case.revision = 2; detail.case.assignedTo = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    return { ok: false, error: { code: 'conflict', message: 'Another reviewer changed this case.' } };
  });
  open(); await enterReason(); fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await screen.findByText(/Another reviewer owns/);
  expect(screen.getByLabelText<HTMLTextAreaElement>('Reason or note').value).toBe('Reviewed the full match evidence');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save review' }).disabled).toBe(true);
  expect(rpc.mock.calls.filter(call => call[0] === 'admin_fair_play_review')).toHaveLength(1);
});
it('makes confirmation a finding without issuing any account or rating RPC', async () => {
  open(); await enterReason();
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'confirm' } });
  expect(screen.getByText(/Account access, ratings and season eligibility stay unchanged/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await screen.findByText('Concern confirmed');
  expect(rpc.mock.calls.every(call => ['admin_fair_play_get', 'admin_fair_play_review'].includes(call[0]))).toBe(true);
  expect(screen.getByLabelText<HTMLSelectElement>('Action').options).toHaveLength(1);
  expect(screen.getByLabelText<HTMLSelectElement>('Action').value).toBe('note');
});
it('shows read-only access and honest stale health', async () => {
  access.admin.capabilities = ['fair_play.view']; detail.health.stale = true;
  open(); await screen.findByText(/Evidence scanner needs attention/);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save review' })).toBeNull();
  expect(screen.getByText(/queue may be incomplete/)).toBeTruthy();
});
it('distinguishes unavailable sources from an empty queue', async () => {
  rpc.mockRejectedValue(new Error('Fair-play source unavailable. Retry shortly.'));
  open('/fair-play'); await screen.findByRole('alert');
  expect(screen.queryByText(/No cases with this status/)).toBeNull();
});
it('requires a successful refresh before a new decision after the detail source fails', async () => {
  open(); await enterReason();
  rpc.mockRejectedValueOnce(new Error('Source temporarily unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh evidence' }));
  await screen.findByRole('alert');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save review' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh evidence' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save review' }).disabled).toBe(false);
});
it('shows incomplete coverage while an active scanner has pending analyses', async () => {
  detail.health.pendingSubjects = 2;
  open('/fair-play');
  await screen.findByText(/2 players awaiting analysis/);
  expect(screen.getByText(/queue may be incomplete/)).toBeTruthy();
});
it('discards a late private response after the authenticated account changes', async () => {
  let resolve: ((value: unknown) => void) | undefined;
  rpc.mockImplementation(() => new Promise(done => { resolve = done; }));
  const view = open(); await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  access.admin.userId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  await act(async () => { resolve!(structuredClone(detail)); });
  await waitFor(() => expect(view.client.getQueryCache().getAll().some(query => query.state.status === 'error')).toBe(true));
  expect(view.client.getQueriesData({ queryKey: FAIR_PLAY_KEY }).every(([, data]) => !data)).toBe(true);
  expect(screen.queryByText('Player One')).toBeNull();
});
