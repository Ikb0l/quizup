import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchRankedResetStatus } from './api';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));

beforeEach(() => rpc.mockReset());

describe('ranked reset status RPC', () => {
  it('accepts a null status before the first reset job exists', async () => {
    rpc.mockResolvedValueOnce(null);
    await expect(fetchRankedResetStatus()).resolves.toBeNull();
    expect(rpc).toHaveBeenCalledWith('admin_get_ranked_reset_status', {});
  });

  it('preserves an existing reset job', async () => {
    rpc.mockResolvedValueOnce({
      jobId: 'job-1', status: 'completed', stage: 'completed', reason: 'test',
      createdAt: 1, updatedAt: 2, completedAt: 2,
      totals: { players: 0, categoryLeaderboards: 0 },
      progress: { playersProcessed: 0, playersTotal: 0,
        categoryBoardsProcessed: 0, categoryBoardsTotal: 0,
        categoryRecordsDeleted: 0, matchHistoryRowsDeleted: 0 },
      error: null,
    });
    await expect(fetchRankedResetStatus()).resolves.toMatchObject({ jobId: 'job-1', status: 'completed' });
  });
});
