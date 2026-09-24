const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeTournamentRewards } = require('../../build/main/tournament-rewards');
const { rpcGetMyTournaments } = require('../../build/features/tournaments');

test('legacy payout fields remain visible and survive an unrelated edit round trip', () => {
  const stored = { '1st': { mmr_bonus: 100, coins: 2000, badge: 'tournament_champion' }, participant: { coins: 50 } };
  const readResponse = sanitizeTournamentRewards(stored);
  assert.deepEqual(readResponse, stored);
  assert.deepEqual(sanitizeTournamentRewards(JSON.parse(JSON.stringify(readResponse))), stored);
  assert.deepEqual(sanitizeTournamentRewards({ ...readResponse, '1st': { ...readResponse['1st'], mmr_bonus: 125 } }),
    { ...stored, '1st': { ...stored['1st'], mmr_bonus: 125 } });
});

test('reward normalization mirrors payable positive values without inventing legacy rewards', () => {
  assert.deepEqual(sanitizeTournamentRewards({ '1st': { mmr_bonus: 100 }, participant: {} }),
    { '1st': { mmr_bonus: 100 }, participant: {} });
  assert.deepEqual(sanitizeTournamentRewards({ a: { coins: '25.9', badge: ' badge_key ', mmr_bonus: '10.1' },
    b: { coins: -3, badge: ' ', mmr_bonus: 0 }, c: null }),
    { a: { coins: 25, badge: 'badge_key', mmr_bonus: 10 }, b: {}, c: {} });
  assert.deepEqual(sanitizeTournamentRewards([]), {});
  assert.deepEqual(sanitizeTournamentRewards(null), {});
});

test('personal tournament DTO includes legacy payout fields for the player/admin contract', () => {
  const rewards = { '1st': { mmr_bonus: 100, coins: 2000, badge: 'tournament_champion' }, participant: { coins: 50 } };
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const result = JSON.parse(rpcGetMyTournaments({ userId: 'player' }, logger, { sqlQuery(sql) {
    if (sql.includes('FROM tournaments') && sql.includes('tournament_participants')) return [{
      id: 'event', name: 'Legacy rewards', rewards, bot_policy: {}, min_mmr: 0, max_mmr: 10000,
      bracket_size: 8, question_count: 5, status: 'completed', participant_count: 8,
    }];
    return [];
  } }, '{}'));
  assert.deepEqual(result.tournaments[0].rewards, rewards);
});

test('personal results page beyond twenty uses a stable order and independent filter', () => {
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const rows = Array.from({ length: 27 }, (_, i) => ({
    id: `event_${i}`, name: `Event ${i}`, status: 'completed', participant_status: 'eliminated',
    user_participant_id: `entry_${i}`, tournament_start: new Date(2026, 8, 27 - i).toISOString(),
    min_mmr: 0, max_mmr: 10000, bracket_size: 8, question_count: 5, rewards: {}, bot_policy: {},
  }));
  const seenQueries = [];
  const nk = { sqlQuery(sql, params = []) {
    if (sql.includes('FROM tournaments t')) {
      seenQueries.push({ sql, params });
      return rows.slice(params[2], params[2] + params[1]);
    }
    return [];
  } };
  const ctx = { userId: 'player' };
  const first = JSON.parse(rpcGetMyTournaments(ctx, logger, nk, JSON.stringify({ filter: 'results', limit: 20, offset: 0 })));
  const second = JSON.parse(rpcGetMyTournaments(ctx, logger, nk, JSON.stringify({ filter: 'results', limit: 20, offset: first.nextOffset })));
  assert.equal(first.hasMore, true);
  assert.equal(second.hasMore, false);
  assert.equal(second.nextOffset, null);
  assert.equal(new Set([...first.tournaments, ...second.tournaments].map(t => t.id)).size, 27);
  assert.deepEqual(seenQueries.map(q => q.params), [['player', 21, 0], ['player', 21, 20]]);
  assert.ok(seenQueries.every(q => q.sql.includes("tp.status IN ('eliminated', 'forfeited', 'disqualified', 'winner')")
    && q.sql.includes('ORDER BY t.tournament_start DESC, t.id DESC')));
});
