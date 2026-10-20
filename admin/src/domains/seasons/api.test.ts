import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSeason, operateSeason, publishSeason } from './api';
import { fixtureDetail, fixtureRules, fixtureId } from './fixtures.test-support';
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));
vi.mock('../../stores/authStore', () => ({ useAdminAuthStore: Object.assign(vi.fn(), { getState: () => ({ admin: { userId: 'operator' } }) }) }));
beforeEach(() => vi.clearAllMocks());
describe('season admin RPC', () => {
  it('preserves an uncertain save identity and sends the exact draft revision and body', async () => {
    rpc.mockRejectedValueOnce(new Error('Request timed out')).mockResolvedValueOnce(fixtureDetail());
    const input = { seasonId: fixtureId, expectedRevision: 7, rules: fixtureRules() };
    await expect(saveSeason(input)).rejects.toThrow('timed out'); await saveSeason(input);
    expect(rpc.mock.calls[0][0]).toBe('admin_save_season_v2'); expect(rpc.mock.calls[1][1]).toEqual(rpc.mock.calls[0][1]); expect(rpc.mock.calls[1][1]).toMatchObject(input); expect(rpc.mock.calls[1][1].operationId).toBeTruthy();
  });
  it('does not accept a generic success envelope in place of a persisted revision', async () => { rpc.mockResolvedValue({ success: true }); await expect(saveSeason({ expectedRevision: 0, rules: fixtureRules() })).rejects.toThrow('Invalid RPC response'); });
  it('uses the explicit preview identity when publishing and the durable entitlement for retry', async () => { rpc.mockResolvedValue(fixtureDetail()); await publishSeason({ seasonId: fixtureId, expectedRevision: 7, previewId: 'reviewed-preview' }); expect(rpc.mock.calls[0][1]).toMatchObject({ expectedRevision: 7, previewId: 'reviewed-preview' }); await operateSeason({ seasonId: fixtureId, expectedRevision: 7, operation: 'retry_awards', reason: 'Receipt verified', entitlementId: 'grant-identity' }); expect(rpc.mock.calls[1][1]).toMatchObject({ operation: 'retry_awards', entitlementId: 'grant-identity' }); });
});
