const { withVerifiedAdmin } = require('../helpers/verified-admin');
const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcAdminRepairUserMmrProjection } = require('../../build/main/admin.js');

const actor = '11111111-1111-4111-8111-111111111111';
const player = '22222222-2222-4222-8222-222222222222';
const operationId = '33333333-3333-4333-8333-333333333333';
const ctx = { userId: actor, env: { ADMIN_TELEGRAM_IDS: '1' } };
const logger = { info() {}, warn() {}, error() {} };

test('MMR reporting repair replays the canonical receipt without another rating write', () => {
  let projectionUnavailable = true, projections = 0, leaderboardWrites = 0, storageWrites = 0;
  const receipt = { actorId: actor, operationId, oldMmr: 1500, newMmr: 1700,
    reason: 'Manual correction', telegramId: 5 };
  const nk = {
    storageRead(requests) {
      return requests.map(request => {
        if (request.collection === 'effect_receipts') return { ...request, value: receipt };
        if (request.userId === actor) return { ...request, value: { telegramId: 1 } };
        if (request.key === 'global_mmr') return { ...request, value: { mmr: 1700 } };
        if (request.key === 'category_mmr') return { ...request, value: {} };
        return { ...request, value: { firstName: 'Player' } };
      });
    },
    storageWrite() { storageWrites++; throw new Error('Rating must not be reapplied'); },
    leaderboardRecordWrite() { leaderboardWrites++; },
    sqlQuery(sql, params) {
      if (sql.includes('FROM user_bans')) return [];
      if (sql.includes('project_admin_mmr_adjustment')) {
        projections++;
        assert.deepEqual(params.slice(4,8), [1500,1700,'Manual correction',operationId]);
        if (projectionUnavailable) throw new Error('Reporting database unavailable');
        return [{ project_admin_mmr_adjustment: true }];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  withVerifiedAdmin(nk, actor, 1);
  const payload = JSON.stringify({ userId: player, operationId });
  const pending = JSON.parse(rpcAdminRepairUserMmrProjection(ctx,logger,nk,payload));
  assert.equal(pending.projectionPending,true);
  assert.equal(pending.reportingPending,true);
  projectionUnavailable = false;
  const repaired = JSON.parse(rpcAdminRepairUserMmrProjection(ctx,logger,nk,payload));
  assert.equal(repaired.projectionPending,false);
  assert.equal(projections,2);
  assert.equal(leaderboardWrites,8);
  assert.equal(storageWrites,0);
  receipt.actorId = player;
  assert.throws(() => rpcAdminRepairUserMmrProjection(ctx,logger,nk,payload), /receipt unavailable/);
});
