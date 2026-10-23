const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const { rpcAdminPreviewCompetitionRemoval, rpcAdminRemoveCompetition, rpcAdminGetCompetitionRemovalReceipt } = require('../../build/main/competition-removal');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
function fixture(level = 'super_admin') {
  const ctx = { userId: randomUUID(), env: {} }, calls = [];
  const nk = { sqlQuery(sql, params) {
    if (sql.includes('FROM admin_users')) return [{ admin_level: level }];
    if (sql.includes('FROM user_bans')) return [];
    calls.push({ sql, params }); return [{ result: JSON.stringify({ success: true }) }];
  } };
  withVerifiedAdmin(nk, ctx.userId, 42); return { ctx, nk, calls };
}
test('all removal endpoints require a live super administrator before exposing impact or records', () => {
  for (const endpoint of [rpcAdminPreviewCompetitionRemoval, rpcAdminRemoveCompetition, rpcAdminGetCompetitionRemovalReceipt]) {
    const f = fixture('admin'); assert.throws(() => endpoint(f.ctx, logger, f.nk, '{}'), /Super admin/); assert.equal(f.calls.length, 0);
  }
});
test('removal preview validates kind and identity and binds the actor', () => {
  const f = fixture(), id = randomUUID();
  rpcAdminPreviewCompetitionRemoval(f.ctx, logger, f.nk, JSON.stringify({ kind: 'tournament', entityId: id }));
  assert.deepEqual(f.calls[0].params, [f.ctx.userId, 'tournament', id]);
  assert.match(f.calls[0].sql, /serverNowMs.*season_ms\(clock_timestamp\(\)\)/, 'expiry countdown uses the database clock');
  assert.throws(() => rpcAdminPreviewCompetitionRemoval(f.ctx, logger, f.nk, JSON.stringify({ kind: 'unknown', entityId: id })), /Unknown competition/);
  assert.throws(() => rpcAdminPreviewCompetitionRemoval(f.ctx, logger, f.nk, JSON.stringify({ kind: 'season', entityId: 'unsafe-id' })), /Invalid season identity/);
});
test('deletion requires reviewed identity, exact name and bounded plain-text reason', () => {
  const f = fixture(), previewId = randomUUID(), payload = { previewId, confirmName: 'Exact event', reason: 'Wrong event created' };
  rpcAdminRemoveCompetition(f.ctx, logger, f.nk, JSON.stringify(payload));
  assert.deepEqual(f.calls[0].params, [f.ctx.userId, previewId, payload.confirmName, payload.reason]);
  assert.throws(() => rpcAdminRemoveCompetition(f.ctx, logger, f.nk, JSON.stringify({ ...payload, reason: 'no' })), /plain-text reason/);
  assert.throws(() => rpcAdminRemoveCompetition(f.ctx, logger, f.nk, JSON.stringify({ ...payload, force: true })), /Unsupported/);
  assert.throws(() => rpcAdminRemoveCompetition(f.ctx, logger, f.nk, JSON.stringify({ tournamentId: randomUUID() })), /Unsupported/);
});
