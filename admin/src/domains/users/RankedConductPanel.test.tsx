import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RankedConductPanel } from './RankedConductPanel';

const { rpc, access } = vi.hoisted(() => ({ rpc: vi.fn(), access: { lift: true } }));
vi.mock('../../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));
vi.mock('../../hooks/useRBAC', () => ({ useRBAC: () => ({ canPerform: () => access.lift }) }));
const userId = '124c5f97-2c94-4331-87e5-b11b3ab684d9';
let data: Record<string, unknown>;
beforeEach(() => {
  access.lift = true;
  data = { serverTimeMs: Date.now(), cooldownUntil: Date.now() + 300000, revision: 3, reviewRequired: true,
    history: [{ matchId: 'game-one', at: Date.now(), reason: 'disconnect' }], reviewEvents: [], lifts: [] };
  rpc.mockReset().mockImplementation(async name => {
    if (name === 'admin_get_ranked_conduct') return structuredClone(data);
    data = { ...data, cooldownUntil: 0, revision: 4 };
    return { success: true };
  });
});
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><RankedConductPanel userId={userId} /></QueryClientProvider>);
}
it('shows the evidence and requires a reason before lifting with the loaded revision', async () => {
  open();
  expect(await screen.findByText('Reconnect allowance expired')).toBeTruthy();
  expect(screen.getByText(/does not establish cheating/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Lift restriction' }));
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Lift ranked restriction' });
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Confirmed provider outage  ' } });
  fireEvent.click(button);
  await screen.findByText('No active ranked restriction.');
  expect(rpc).toHaveBeenCalledWith('admin_lift_ranked_restriction', {
    userId, expectedRevision: 3, reason: 'Confirmed provider outage', operationId: expect.any(String),
  });
});
it('retries an ambiguous response with the same operation identity', async () => {
  let once = true;
  rpc.mockImplementation(async name => {
    if (name === 'admin_get_ranked_conduct') return structuredClone(data);
    if (once) { once = false; throw new Error('Response lost'); }
    data.cooldownUntil = 0;
    return { success: true };
  });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Lift restriction' }));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Verified connection problem' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lift ranked restriction' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Lift ranked restriction' }));
  await screen.findByText('No active ranked restriction.');
  const calls = rpc.mock.calls.filter(call => call[0] === 'admin_lift_ranked_restriction');
  expect(calls).toHaveLength(2);
  expect(calls[1][1]).toEqual(calls[0][1]);
});
it('offers refresh after a stale revision without dropping the entered reason', async () => {
  rpc.mockImplementation(async name => {
    if (name === 'admin_get_ranked_conduct') return structuredClone(data);
    data.revision = 4;
    throw new Error('Conduct changed. Reload before lifting the restriction.');
  });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Lift restriction' }));
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(input, { target: { value: 'Reviewed this incident' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lift ranked restriction' }));
  await screen.findByText(/Conduct changed/);
  expect(input.value).toBe('Reviewed this incident');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh conduct' }));
  await waitFor(() => expect(rpc.mock.calls.filter(call => call[0] === 'admin_get_ranked_conduct')).toHaveLength(2));
});
it('lets a read-only admin review history without exposing the lift form', async () => {
  access.lift = false;
  open();
  await screen.findByText('Reconnect allowance expired');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Lift ranked restriction' })).toBeNull();
});

it('requires review of a new incident before an open form can lift its restriction', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Lift restriction' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Reviewed this incident' } });
  data = { ...data, revision: 4, cooldownUntil: Date.now() + 900000,
    history: [{ matchId: 'new-incident', at: Date.now(), reason: 'surrender' }] };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh conduct' }));
  await screen.findByText('Left match');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Lift ranked restriction' }).disabled).toBe(true);
  expect(rpc.mock.calls.some(call => call[0] === 'admin_lift_ranked_restriction')).toBe(false);
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Reviewed this incident');
  fireEvent.click(screen.getByRole('button', { name: 'Use reviewed restriction' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lift ranked restriction' }));
  await screen.findByText('No active ranked restriction.');
  expect(rpc).toHaveBeenCalledWith('admin_lift_ranked_restriction', expect.objectContaining({ expectedRevision: 4 }));
});

it('does not silently lift a new restriction after an earlier lift loses its response', async () => {
  const original = rpc.getMockImplementation()!;
  let failOnce = true;
  rpc.mockImplementation(async (name, payload) => {
    if (name === 'admin_lift_ranked_restriction' && failOnce) {
      failOnce = false;
      data = { ...data, revision: 5, cooldownUntil: Date.now() + 900000 };
      throw new Error('Response lost');
    }
    return original(name, payload);
  });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Lift restriction' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Verified outage' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lift ranked restriction' }));
  await screen.findByText('Connection interrupted. Refresh to check the current status.');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh conduct' }));
  await screen.findByRole('button', { name: 'Use reviewed restriction' });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Lift ranked restriction' }).disabled).toBe(true);
  expect(rpc.mock.calls.filter(call => call[0] === 'admin_lift_ranked_restriction')).toHaveLength(1);
});

it('does not offer another lift when the removal succeeded but the status refresh failed', async () => {
  const original = rpc.getMockImplementation()!;
  let removed = false;
  let failReads = true;
  rpc.mockImplementation(async (name, payload) => {
    if (name === 'admin_get_ranked_conduct' && removed && failReads) throw new Error('Read unavailable');
    const result = await original(name, payload);
    if (name === 'admin_lift_ranked_restriction') removed = true;
    return result;
  });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Lift restriction' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Verified outage' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lift ranked restriction' }));
  await screen.findByText(/Showing the last known status/);
  expect(screen.getByText(/Restriction removal saved/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Lift restriction' })).toBeNull();
  failReads = false;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh conduct' }));
  await screen.findByText('No active ranked restriction.');
  expect(screen.queryByText(/Restriction removal saved/)).toBeNull();
  expect(rpc.mock.calls.filter(call => call[0] === 'admin_lift_ranked_restriction')).toHaveLength(1);
});

it('shows a duration from server time when the admin clock differs and keeps IDs in details', async () => {
  data = { ...data, serverTimeMs: Date.now() + 86400000, cooldownUntil: Date.now() + 86400000 + 300000 };
  open();
  await screen.findByText('Ranked restricted');
  const countdown = screen.getByLabelText('Restriction time remaining');
  expect(countdown.textContent).toMatch(/[45]m.*remaining/);
  const details = screen.getByText('Match details').closest('details');
  expect(details?.open).toBe(false);
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Lift restriction' }));
  expect(screen.getByRole('textbox')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(rpc.mock.calls.some(call => call[0] === 'admin_lift_ranked_restriction')).toBe(false);
});

it('shows five recent incidents initially and keeps earlier evidence available', async () => {
  data = { ...data, cooldownUntil: 0, history: Array.from({ length: 8 }, (_, index) => ({ matchId: `game-${index}`, at: Date.now() + index, reason: 'afk' })) };
  open();
  await screen.findByText('Ranked available');
  expect(screen.getAllByText('Inactive')).toHaveLength(5);
  fireEvent.click(screen.getByRole('button', { name: 'Show more incidents (3 remaining)' }));
  expect(screen.getAllByText('Inactive')).toHaveLength(8);
});
