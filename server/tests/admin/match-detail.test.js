const { withVerifiedAdmin } = require('../helpers/verified-admin');
const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcAdminGetMatch } = require('../../build/main/admin.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const questions = [{ questionId: 'question-1', questionText: 'O‘zbekiston: to‘g‘ri javob? 日本語 🎯', correctIndex: 0,
  player1Answer: null, player1TimeMs: null, player2Answer: 0, player2TimeMs: 1234 }];

function getMatch(questionsData) {
  const nk = {
    storageRead: () => [{ value: { telegramId: 123 } }],
    sqlQuery: sql => sql.includes('FROM match_history m') ? [{ match_id: 'match-1', questions_data: questionsData }] : [],
  };
  withVerifiedAdmin(nk, 'admin', 123);
  return JSON.parse(rpcAdminGetMatch({ userId: 'admin', env: { ADMIN_TELEGRAM_IDS: '123' } }, logger, nk, '{"matchId":"match-1"}')).match;
}

for (const [name, encode] of [
  ['decoded JSON', value => value],
  ['JSON text', JSON.stringify],
  ['Nakama UTF-8 byte array', value => Array.from(Buffer.from(JSON.stringify(value), 'utf8'))],
]) {
  test(`match details preserve question objects and null answers from ${name}`, () => {
    assert.deepEqual(getMatch(encode(questions)).questionsData, questions);
  });
  test(`match details preserve an empty question list from ${name}`, () => {
    assert.deepEqual(getMatch(encode([])).questionsData, []);
  });
}
test('match details with no recorded questions return an empty list', () => {
  assert.deepEqual(getMatch(null).questionsData, []);
});
