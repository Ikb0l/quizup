import { vi } from 'vitest';
import adminNakama from './nakama';

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(adminNakama, { session: { user_id: 'deadline-fixture', token: 'fixture-token', isexpired: () => false } });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  adminNakama.logout();
});
function delayedResponse(delay: number) {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => setTimeout(() => resolve(
    new Response(JSON.stringify({ payload: JSON.stringify({ success: true }) }), { headers: { 'Content-Type': 'application/json' } }),
  ), delay))));
}

it('the actual SDK accepts an 8-second response instead of applying its hidden 7-second timeout', async () => {
  delayedResponse(8000);
  const result = adminNakama.rpc('deadline_fixture').then(value => ({ value }), error => ({ error }));
  await vi.advanceTimersByTimeAsync(8000);
  expect(await result).toEqual({ value: { success: true } });
});

it('a publication deadline applies to the actual SDK as well as the outer RPC timer', async () => {
  delayedResponse(35000);
  const result = adminNakama.rpc('deadline_fixture', {}, 120000).then(value => ({ value }), error => ({ error }));
  await vi.advanceTimersByTimeAsync(35000);
  expect(await result).toEqual({ value: { success: true } });
});

it('requests still stop at their configured deadline', async () => {
  delayedResponse(2000);
  const result = adminNakama.rpc('deadline_fixture', {}, 1000).catch(error => error);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await result).toMatchObject({ message: 'RPC deadline_fixture timed out after 1000ms' });
});

it('preserves a decoded null when an administrator checks for the first reset job', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ payload: 'null' }), {
    headers: { 'Content-Type': 'application/json' },
  })));
  expect(await adminNakama.rpc('admin_get_ranked_reset_status', {})).toBeNull();
});
