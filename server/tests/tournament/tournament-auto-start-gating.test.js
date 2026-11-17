const test = require('node:test');
const assert = require('node:assert/strict');

const { autoResolveReadyBotMatches } = require('../../build/main/tournament-advance.js');

function createLogger() {
  return { info() {}, warn() {}, error() {}, debug() {} };
}

test('human-vs-bot auto-start only scans matches whose operations admission is playable', () => {
  const queries = [];
  const locks = new Set();
  const nk = {
    sqlQuery(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('SELECT EXISTS') && sql.includes('tournament_participants')) {
        return [{ has_bots: true }];
      }
      if (sql.includes('INSERT INTO runtime_locks')) {
        const owner = String(params[1]);
        locks.add(owner);
        return [{ owner }];
      }
      if (sql.includes('SELECT tm.id, tm.player1_participant_id, tm.player2_participant_id')) {
        return [];
      }
      if (sql.includes('SELECT tm.id') && sql.includes('p1.is_bot = true AND (p2.is_bot = false')) {
        return [];
      }
      return [];
    },
    sqlExec(sql, params = []) {
      if (sql.includes('DELETE FROM runtime_locks')) locks.delete(String(params[0]));
    },
  };

  assert.equal(autoResolveReadyBotMatches(nk, createLogger(), 'tournament-1'), 0);

  const humanVsBot = queries.find(({ sql }) =>
    sql.includes('p1.is_bot = true AND (p2.is_bot = false'));
  assert.ok(humanVsBot, 'human-vs-bot auto-start query was not evaluated');
  assert.match(
    humanVsBot.sql,
    /tournament_match_admission\(tm\.id\)->>'state' IN\('ready','legacy'\)/,
    'held and disputed matches must not be auto-started'
  );
});
