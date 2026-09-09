const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcGetMatchHistory, rpcGetDetailedProfile } = require('../../build/main/rpc-core.js');
const logger = { error() {}, warn() {}, info() {}, debug() {} };

test('explicit profile/history user IDs cannot bypass authentication', () => {
  for (const rpc of [rpcGetMatchHistory, rpcGetDetailedProfile]) {
    assert.throws(() => rpc({}, logger, {
      storageRead() { assert.fail('read private history before authentication'); },
      accountGetId() { assert.fail('read private profile before authentication'); },
    }, JSON.stringify({ userId: '6e9b9b96-2ff5-44d9-8094-9fb56254617a' })), /Authentication required/);
  }
});
