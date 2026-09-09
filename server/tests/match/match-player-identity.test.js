const test = require('node:test');
const assert = require('node:assert/strict');
const { matchJoin } = require('../../build/main/match-handlers.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const id = '11111111-1111-4111-8111-111111111111';
function fixture() {
  const presence = { userId: id, sessionId: 'session-one', username: 'user_123456789' };
  const state = { phase: 'waiting', category: 'grammar', players: {}, botMatch: false, practiceMode: false };
  const messages = [];
  const records = {
    telegram: { telegramId: 123456789, firstName: 'Шоҳрух', lastName: 'Каримов', photoUrl: 'https://example.com/telegram.jpg' },
    profile_overrides: { displayName: 'Oʻtkir', avatarUrl: 'https://example.com/chosen.jpg' },
  };
  const nk = {
    accountGetId: () => ({ user: { userId: id, username: presence.username, displayName: '' } }),
    usersGetId: () => [{ userId: id, username: presence.username, displayName: '' }],
    storageRead: requests => requests.filter(r => records[r.key]).map(r => ({ ...r, value: records[r.key] })),
    storageWrite() {}, sqlQuery: () => [],
  };
  const dispatcher = { broadcastMessage: (code, data) => messages.push({ code, data: JSON.parse(data) }) };
  return { presence, state, records, nk, messages, join: () => matchJoin({}, logger, nk, dispatcher, 1, state, [presence]) };
}

test('match join publishes the saved public name and avatar, and reconnect cannot restore the internal login name', () => {
  const f = fixture();
  f.join();
  assert.equal(f.state.players[id].username, 'Oʻtkir');
  assert.equal(f.state.players[id].avatarUrl, 'https://example.com/chosen.jpg');
  assert.equal(f.messages.find(m => m.code === 1).data.players[0].username, 'Oʻtkir');
  f.records.profile_overrides.displayName = 'Шоҳрух K.';
  f.presence.sessionId = 'session-two';
  f.join();
  assert.equal(f.state.players[id].username, 'Шоҳрух K.');
  assert.equal(f.presence.username, 'user_123456789');
});

test('Telegram-only names preserve Unicode and an unavailable identity lookup does not block a player', () => {
  const f = fixture();
  delete f.records.profile_overrides;
  f.join();
  assert.equal(f.state.players[id].username, 'Шоҳрух Каримов');
  assert.equal(f.state.players[id].avatarUrl, 'https://example.com/telegram.jpg');
  f.state.players[id].score = 450;
  f.nk.usersGetId = () => { throw Error('temporary lookup failure'); };
  f.join();
  assert.equal(f.state.players[id].username, 'Шоҳрух Каримов');
  assert.equal(f.state.players[id].score, 450);
  const firstJoin = fixture();
  firstJoin.nk.usersGetId = f.nk.usersGetId;
  firstJoin.join();
  assert.match(firstJoin.state.players[id].username, /^Player [A-Z0-9]{5}$/);
  assert.equal(firstJoin.state.players[id].connected, true);
});
