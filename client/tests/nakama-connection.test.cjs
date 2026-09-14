const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const source = fs
  .readFileSync(path.join(__dirname, '../src/shared/lib/nakama.ts'), 'utf8')
  .replaceAll('import.meta.env', "({ VITE_NAKAMA_KEY: 'test-key' })");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
function fixture() {
  const sockets = [],
    exports = {};
  class Client {
    createSocket() {
      let resolve, reject;
      const promise = new Promise((a, b) => {
        resolve = a;
        reject = b;
      });
      const socket = {
        resolve,
        reject,
        disconnects: 0,
        joins: [],
        joinMetadata: [],
        connect: () => promise,
        disconnect() {
          this.disconnects++;
        },
        async joinMatch(id, token, metadata) {
          this.joins.push(id);
          this.joinMetadata.push(metadata);
        },
      };
      sockets.push(socket);
      return socket;
    }
  }
  vm.runInNewContext(compiled, {
    exports,
    Error,
    TextEncoder,
    TextDecoder,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console: { warn() {}, error() {} },
    require(id) {
      if (id === '@heroiclabs/nakama-js') return { Client };
      throw new Error(id);
    },
  });
  const api = exports.default;
  api.session = { user_id: 'player-one', isexpired: () => false };
  return { api, sockets };
}

test('authentication and match recovery share one pending socket connection', async () => {
  const { api, sockets } = fixture();
  const auth = api.connect(),
    recovery = api.connect();
  await flush();
  const count = sockets.length;
  for (const socket of sockets) socket.resolve();
  const connected = await Promise.all([auth, recovery]);
  assert.equal(count, 1, 'recovery must not dispose the socket authentication is opening');
  assert.equal(connected[0], connected[1]);
  assert.equal(sockets[0].disconnects, 0);
  await api.joinMatch('series-game-two');
  assert.deepEqual(sockets[0].joins, ['series-game-two']);
});

test('connect preserves an already connected socket for the same session', async () => {
  const { api, sockets } = fixture();
  const first = api.connect();
  await flush();
  sockets[0].resolve();
  await first;
  const again = api.connect();
  await flush();
  for (const socket of sockets) socket.resolve();
  await again;
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].disconnects, 0);
});

test('logging out during a handshake cannot revive the old connection', async () => {
  const { api, sockets } = fixture();
  const pending = api.connect();
  await flush();
  const outcome = pending.then(
    () => 'connected',
    () => 'cancelled'
  );
  api.disconnect();
  sockets[0].resolve();
  await outcome;
  assert.equal(api.getConnectionState(), 'disconnected');
  assert.equal(api.getSocket(), null);
  assert.equal(await outcome, 'cancelled');
});

test('a superseded handshake cannot change a newer account connection', async () => {
  const { api, sockets } = fixture();
  const first = api.connect().catch((e) => e);
  await flush();
  api.session = { user_id: 'player-two', isexpired: () => false };
  const second = api.connect();
  await flush();
  sockets[1].resolve();
  await second;
  sockets[0].reject(new Error('Old connection closed'));
  await first;
  assert.equal(api.getConnectionState(), 'connected');
  assert.equal(api.getSocket(), sockets[1]);
  assert.equal(sockets[0].disconnects, 1);
});

test('a failed handshake releases the attempt so an explicit retry can succeed', async () => {
  const { api, sockets } = fixture();
  const first = api.connect().catch((e) => e);
  await flush();
  sockets[0].reject(new Error('Offline'));
  await first;
  const retry = api.connect();
  await flush();
  sockets[1].resolve();
  await retry;
  assert.equal(api.getConnectionState(), 'connected');
  assert.equal(api.getSocket(), sockets[1]);
});


test('match joins advertise delayed-choice support while preserving role metadata for reconnects', async () => {
  const { api, sockets } = fixture();
  const connection = api.connect(); await flush(); sockets[0].resolve(); await connection;
  const metadata = { role: 'spectator' };
  await api.joinMatch('watched-match', undefined, metadata);
  assert.equal(sockets[0].joinMetadata[0].questionSequenceVersion, '2');
  assert.equal(sockets[0].joinMetadata[0].role, 'spectator');
  assert.equal(api.currentMatchMetadata, sockets[0].joinMetadata[0]);
  assert.deepEqual(metadata, { role: 'spectator' });
});
