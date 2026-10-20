const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveDisplayName } = require('../../build/main/utils.js');
const { rpcUpdateProfile } = require('../../build/main/profile.js');

test('public names clean imported formatting while preserving letters, apostrophes and joined emoji', () => {
  const user = { userId: '11111111-1111-4111-8111-111111111111', username: 'user_123456789', displayName: '' };
  const telegram = { telegramId: 123456789, firstName: '  Шоҳрух\n', lastName: '  Каримов  ' };
  assert.equal(resolveDisplayName(user, telegram, { displayName: '\u200b Oʻtkir\t  Karimov\n' }), 'Oʻtkir Karimov');
  assert.equal(resolveDisplayName(user, telegram, { displayName: '\u200b\u200d\ufe0f' }), 'Шоҳрух Каримов');
  assert.equal(resolveDisplayName(user, telegram, { displayName: '👩🏽‍💻 Oʻgʻiloy' }), '👩🏽‍💻 Oʻgʻiloy');
  assert.equal(resolveDisplayName({ ...user, displayName: '\ufffd' }, telegram, {}), 'Шоҳрух Каримов');
});

test('profile edits save the same cleaned name to the account and override and reject invisible names before writing', t => {
  t.mock.method(Math, 'random', () => 0);
  const accounts = [], writes = [];
  const nk = {
    storageRead: () => [], storageWrite() {},
    storageList: () => ({ objects: [] }),
    sha256Hash: value => require('node:crypto').createHash('sha256').update(value).digest('hex'),
    multiUpdate: (updates, rows) => { accounts.push(...updates); writes.push(...rows); },
    accountGetId: () => ({ user: { userId: 'player-1', username: 'unchanged-login' } }),
  };
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const edit = displayName => rpcUpdateProfile({ userId: 'player-1' }, logger, nk, JSON.stringify({ displayName }));
  edit('\u200b Oʻtkir\t  Karimov\n');
  assert.equal(accounts[0].username, undefined, 'public-name edits do not change the account login');
  assert.equal(accounts[0].displayName, 'Oʻtkir Karimov');
  assert.equal(writes[0].value.displayName, 'Oʻtkir Karimov');
  assert.throws(() => edit('\u200b\u200d\ufe0f'), /Display name/);
  assert.equal(accounts.length, 1);
  assert.equal(writes.length, 1);
});

test('missing names get a stable short alias without exposing the Telegram login suffix', () => {
  const user = { userId: '11111111-1111-4111-8111-111111111111', username: 'shunchakibilganlarim_123456789' };
  const name = resolveDisplayName(user, { telegramId: 123456789, firstName: '\u200b' }, {});
  assert.match(name, /^Player [A-Z0-9]{5}$/);
  assert.equal(resolveDisplayName(user, {}, {}), name);
  assert.notEqual(resolveDisplayName({ ...user, userId: '22222222-2222-4222-8222-222222222222' }, {}, {}), name);
  assert.equal(resolveDisplayName(user, { username: 'real_handle' }, {}), 'real_handle');
  assert.equal(resolveDisplayName({ ...user, username: 'web_nickname' }, {}, {}), 'web_nickname');
  assert.equal(resolveDisplayName(user, {}, { displayName: 'My_Name_123456789' }), 'My_Name_123456789');
});
