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
function fixture(options = {}) {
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
    sessionStorage: options.sessionStorage,
    setTimeout: options.setTimeout || setTimeout,
    clearTimeout,
    console: { warn() {}, error() {} },
    require(id) {
      if (id.endsWith('/nakamaSession')) return { installNakamaSessionDecoder() {} };
      if (id === '@heroiclabs/nakama-js') return { Client };
      throw new Error(id);
    },
  });
  const api = exports.default;
  api.session = { user_id: 'player-one', isexpired: () => false };
  api.rpc = async (name, payload) => name === 'begin_matchmaking' ? { searchId: payload.searchId, mode: 'global', startedAt: Date.now() } : name === 'cancel_matchmaking' ? { cancelled: true } : {};
  return { api, sockets };
}

test('Telegram and bridge session mapping preserve an explicit zero peak rating', async () => {
  for (const method of ['mini', 'widget', 'bridge']) {
    const { api } = fixture();
    api.client.authenticateCustom = async () => ({ user_id: 'player', username: 'Player', token: 'session' });
    api.getOrCreateAnonSession = async () => ({});
    api.client.rpc = async () => ({ payload: { success: true, telegramId: 42, authToken: 'telegram_42', sessionToken: 'credential' } });
    api.rpc = async () => ({ userId: 'player', globalMmr: { mmr: 1000, peakMmr: 0, gamesPlayed: 0, wins: 0 } });
    api.saveTelegramWebSession = () => {};
    api.saveWebSession = () => {};
    const result = method === 'mini'
      ? await api.authenticateWithTelegram(new URLSearchParams({ user: JSON.stringify({ id: 42 }) }).toString())
      : method === 'widget' ? await api.authenticateWithTelegramLogin({ id: 42 })
      : await api.loginBridge({ bridgeUserId: 'player', bridgeToken: 'signed' });
    assert.equal((result.profile || result.globalMmr).peakMmr, 0, method);
  }
});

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

test('automatic recovery keeps transport connected when an expired match cannot be rejoined', async () => {
  const { api, sockets } = fixture();
  const first = api.connect(); await flush(); sockets[0].resolve(); await first;
  await api.joinMatch('active-match');
  api.session.isexpired = () => true;
  let refreshed = 0, recovered = 0, failed = 0;
  api.client.sessionRefresh = async () => { refreshed++; return { user_id: 'player-one', isexpired: () => false }; };
  api.reconnectBaseDelay = 0; api.maxReconnectAttempts = 1;
  api.setMatchEventCallbacks({ onReconnected: () => recovered++, onReconnectFailed: () => failed++ });
  sockets[0].ondisconnect();
  assert.equal(api.getCurrentMatchId(), null, 'a retained identity is not live socket membership');
  await new Promise(resolve => setTimeout(resolve, 10));
  sockets[1].joinMatch = async () => { throw new Error('Match no longer exists'); };
  sockets[1].resolve(); await flush();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(refreshed, 1); assert.equal(recovered, 1); assert.equal(failed, 0);
  assert.equal(api.getConnectionState(), 'connected');
  assert.equal(api.getCurrentMatchId(), null);
});

test('late matchmaker events cannot consume a replacement ticket', async () => {
  const { api, sockets } = fixture();
  const first = api.connect(); await flush(); sockets[0].resolve(); await first;
  const found = [], removed = [];
  let added = 0;
  sockets[0].addMatchmaker = async () => ({ ticket: ++added === 1 ? 'old' : 'new' });
  sockets[0].removeMatchmaker = async ticket => removed.push(ticket);
  api.setMatchEventCallbacks({ onMatchmakerMatched: data => found.push(data) });
  await api.findMatch('science');
  await api.findMatch('science');
  sockets[0].onmatchmakermatched({ ticket: 'old', match_id: 'obsolete', users: [] });
  assert.equal(api.currentMatchmakerTicket, 'new');
  assert.equal(found.length, 0);
  sockets[0].onmatchmakermatched({ ticket: 'new', match_id: 'current', users: [] });
  assert.equal(found[0].matchId, 'current');
  assert.equal(api.currentMatchmakerTicket, null);
  assert.deepEqual(removed, ['old']);
});

test('a match event before ticket acknowledgement consumes the ticket once', async () => {
  const { api, sockets } = fixture();
  const first = api.connect(); await flush(); sockets[0].resolve(); await first;
  let acknowledge; const found = [];
  sockets[0].addMatchmaker = () => new Promise(resolve => { acknowledge = resolve; });
  api.setMatchEventCallbacks({ onMatchmakerMatched: data => found.push(data) });
  const searching = api.findMatch('science');
  await flush();
  sockets[0].onmatchmakermatched({ ticket: 'early', match_id: 'game', users: [] });
  assert.equal(found.length, 0);
  acknowledge({ ticket: 'early' }); await searching;
  assert.equal(found.length, 1);
  assert.equal(api.currentMatchmakerTicket, null);
  assert.equal(api.isInMatchmaking(), false);
});

test('a cancelled join leaves server membership after late acceptance', async () => {
  const { api, sockets } = fixture();
  const first = api.connect(); await flush(); sockets[0].resolve(); await first;
  let accept; const left = [];
  sockets[0].joinMatch = () => new Promise(resolve => { accept = resolve; });
  sockets[0].leaveMatch = async id => left.push(id);
  const joining = api.joinMatch('abandoned').catch(error => error);
  await flush();
  await api.leaveMatch();
  accept(); await joining;
  assert.deepEqual(left, ['abandoned']);
  assert.equal(api.getCurrentMatchId(), null);
});

test('cancelling during assignment acknowledgement never creates late membership', async () => {
  const { api, sockets } = fixture();
  const connected = api.connect(); await flush(); sockets[0].resolve(); await connected;
  let acknowledge;
  api.rpc = () => new Promise(resolve => { acknowledge = resolve; });
  const joining = api.joinMatch('abandoned').catch(error => error);
  await api.leaveMatch(); acknowledge({});
  assert.match((await joining).message, /cancelled/);
  assert.deepEqual(sockets[0].joins, []);
});

test('a lost solo-start response retries the same operation without creating a new intent', async () => {
  const { api } = fixture();
  const calls = [];
  api.rpc = async (name, payload) => {
    calls.push([name, payload]);
    if (calls.length === 1) throw new Error('RPC timed out after 30000ms');
    return { matchId: 'original-match' };
  };
  assert.equal(await api.startPracticeMatch('science', [], true, 'startup_1234567890'), 'original-match');
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1].startupOperationId, calls[1][1].startupOperationId);
});

test('solo-start retry cannot cross an account change', async () => {
  const { api } = fixture();
  let calls = 0;
  api.rpc = async () => {
    calls++;
    api.session = { user_id: 'player-two', isexpired: () => false };
    throw new Error('RPC timed out after 30000ms');
  };
  await assert.rejects(api.startBotMatch('science', [], true, 'startup_1234567890'), /timed out/);
  assert.equal(calls, 1);
});

test('a cancelled in-flight ticket is removed and cannot replace the newer search ticket', async () => {
  const { api, sockets } = fixture();
  const first = api.connect(); await flush(); sockets[0].resolve(); await first;
  let resolveOld; const removed = [], queries = [];
  sockets[0].removeMatchmaker = async id => removed.push(id);
  sockets[0].addMatchmaker = query => { queries.push(query); return queries.length === 1 ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve({ ticket: 'new' }); };
  const old = api.findMatch('science', 1000, 200, undefined, ['physics'], false).catch(e => e);
  await flush();
  await api.cancelMatchmaking();
  await api.findMatch('science'); resolveOld({ ticket: 'old' }); await old;
  assert.equal(api.currentMatchmakerTicket, 'new'); assert.deepEqual(removed, ['old']);
  assert.equal(queries[0].includes('+properties.subcategory:'), false);
});

test('presence snapshot and session deltas keep multi-session friends online until the last leave', async () => {
  const { api, sockets } = fixture();
  const connecting = api.connect(); await flush(); sockets[0].resolve(); await connecting;
  const updates = [];
  api.setSocialEventCallbacks({ onPresenceUpdate: batch => updates.push(...batch) });
  let resolveFollow;
  sockets[0].followUsers = () => new Promise(resolve => { resolveFollow = resolve; });
  const following = api.followUsers(['friend']);
  sockets[0].onstatuspresence({ joins: [{ user_id: 'friend', session_id: 'b', username: 'friend' }] });
  resolveFollow({ presences: [{ user_id: 'friend', session_id: 'a', username: 'friend' }] });
  await following;
  assert.equal(updates.at(-1).online, true);
  sockets[0].onstatuspresence({ leaves: [{ user_id: 'friend', session_id: 'a', username: 'friend' }] });
  assert.equal(updates.at(-1).online, true);
  const count = updates.length;
  sockets[0].onstatuspresence({ leaves: [{ user_id: 'friend', session_id: 'a', username: 'friend' }] });
  assert.equal(updates.length, count, 'a duplicate leave has no effect');
  sockets[0].onstatuspresence({ leaves: [{ user_id: 'friend', session_id: 'b', username: 'friend' }] });
  assert.equal(updates.at(-1).online, false);

  sockets[0].followUsers = async () => ({ presences: [{ user_id: 'friend', session_id: 'restored', username: 'friend' }] });
  await api.reFollowUsers();
  assert.equal(updates.at(-1).online, true, 'restored snapshot is applied without a new join event');
});

test('an unfollowed friend cannot be restored by a late presence snapshot', async () => {
  const { api, sockets } = fixture();
  const connecting = api.connect(); await flush(); sockets[0].resolve(); await connecting;
  const updates = [];
  api.setSocialEventCallbacks({ onPresenceUpdate: batch => updates.push(...batch) });
  let resolveFollow;
  sockets[0].followUsers = () => new Promise(resolve => { resolveFollow = resolve; });
  sockets[0].unfollowUsers = async () => {};
  const following = api.followUsers(['friend']);
  await api.unfollowUsers(['friend']);
  resolveFollow({ presences: [{ user_id: 'friend', session_id: 'late', username: 'friend' }] });
  await following;
  assert.equal(updates.length, 0);
});

test('an already consumed native ticket is terminal cleanup, without disconnecting or retrying', async () => {
  const { api, sockets } = fixture();
  const connecting = api.connect(); await flush(); sockets[0].resolve(); await connecting;
  let removals = 0;
  sockets[0].addMatchmaker = async () => ({ ticket: 'consumed-ticket' });
  sockets[0].removeMatchmaker = async () => { removals++; throw { code: 3, message: 'Matchmaker ticket not found' }; };
  await api.findMatch('science');
  await api.cancelMatchmaking();
  await api.cancelMatchmaking();
  assert.equal(removals, 1);
  assert.equal(api.isInMatchmaking(), false);
  assert.equal(api.currentMatchmakerTicket, null);
  assert.equal(api.abandonedMatchmakerTickets.size, 0);
  assert.equal(api.ticketRemovalAttempts.size, 0);
  assert.equal(sockets[0].disconnects, 0);
  assert.equal(api.getConnectionState(), 'connected');
});

test('three transient ticket cleanup failures retire the socket before its ticket pool can be reused', async () => {
  const { api, sockets } = fixture();
  const connecting = api.connect(); await flush(); sockets[0].resolve(); await connecting;
  let removals = 0;
  sockets[0].addMatchmaker = async () => ({ ticket: 'stranded-ticket' });
  sockets[0].removeMatchmaker = async () => { removals++; throw new Error('Network request timed out'); };
  await api.findMatch('science');
  await api.cancelMatchmaking();
  assert.equal(removals, 2, 'one immediate attempt and one bounded retry');
  assert.equal(api.isInMatchmaking(), true, 'an unremoved ticket remains tracked');
  await assert.rejects(api.cancelMatchmaking(), /Reconnect and try again/);
  assert.equal(removals, 3);
  assert.equal(sockets[0].disconnects, 1);
  assert.equal(api.getSocket(), null);
  assert.equal(api.getConnectionState(), 'disconnected');
  assert.equal(api.isInMatchmaking(), false, 'closing the native session disposes its tickets');
  assert.equal(api.ticketRemovalAttempts.size, 0);

  const retry = api.connect(); await flush(); sockets[1].resolve(); await retry;
  sockets[1].addMatchmaker = async () => ({ ticket: 'fresh-ticket' });
  await api.findMatch('science');
  assert.equal(api.currentMatchmakerTicket, 'fresh-ticket');
  assert.equal(sockets[0].disconnects, 1);
});

test('only the client holding the previous logical search submits its replacement identity', async () => {
  const first = fixture(), second = fixture();
  const requests = [];
  let owner = null;
  const begin = async (name, payload) => {
    assert.equal(name, 'begin_matchmaking');
    requests.push(payload);
    if (owner && payload.replacesSearchId !== owner) throw new Error('Search already active in another session');
    owner = payload.searchId;
    return { searchId: owner, mode: 'global', startedAt: Date.now() };
  };
  first.api.rpc = begin; second.api.rpc = begin;
  const initial = await first.api.beginMatchmaking('science', ['physics'], false, 'global');
  await assert.rejects(second.api.beginMatchmaking('science', ['physics'], false, 'global'), /another session/);
  assert.equal(requests[1].replacesSearchId, null, 'an unrelated tab must not claim the live owner');
  assert.equal(owner, initial.searchId);
  const replacement = await first.api.beginMatchmaking('science', ['biology'], false, 'global');
  assert.equal(requests[2].replacesSearchId, initial.searchId);
  assert.equal(owner, replacement.searchId);
  assert.notEqual(replacement.searchId, initial.searchId);
});

test('cancellation resolves an allocation in progress and returns its committed match', async () => {
  const { api, sockets } = fixture({ setTimeout: fn => { Promise.resolve().then(fn); return 0; } });
  const connecting = api.connect(); await flush(); sockets[0].resolve(); await connecting;
  const removed = [], cancellations = [];
  sockets[0].addMatchmaker = async () => ({ ticket: 'allocating-ticket' });
  sockets[0].removeMatchmaker = async ticket => removed.push(ticket);
  await api.findMatch('science');
  const searchId = api.logicalSearchId;
  api.rpc = async (name, payload) => {
    assert.equal(name, 'cancel_matchmaking'); cancellations.push(payload.searchId);
    return cancellations.length === 1 ? { pending: true } : { matchId: 'committed-match' };
  };
  const result = await api.cancelMatchmaking();
  assert.equal(result.matchId, 'committed-match');
  assert.deepEqual(cancellations, [searchId, searchId]);
  assert.deepEqual(removed, ['allocating-ticket']);
  assert.equal(api.logicalSearchId, null);
  assert.equal(api.isInMatchmaking(), false);
});

test('an allocation that stays pending has bounded cancellation and retains its recoverable identity', async () => {
  const { api, sockets } = fixture({ setTimeout: fn => { Promise.resolve().then(fn); return 0; } });
  const connecting = api.connect(); await flush(); sockets[0].resolve(); await connecting;
  let cancellations = 0;
  sockets[0].addMatchmaker = async () => ({ ticket: 'pending-ticket' });
  await api.findMatch('science');
  const searchId = api.logicalSearchId;
  api.rpc = async () => { cancellations++; return { pending: true }; };
  await assert.rejects(api.cancelMatchmaking(), /being prepared/);
  assert.equal(cancellations, 5);
  assert.equal(api.logicalSearchId, searchId);
  assert.equal(api.currentMatchmakerTicket, 'pending-ticket');
  assert.equal(api.getConnectionState(), 'connected');
});

test('cancellation before begin acknowledgement cleans up that exact late search', async () => {
  const { api } = fixture();
  let acknowledge;
  const cancelled = [];
  api.rpc = (name, payload) => name === 'begin_matchmaking'
    ? new Promise(resolve => { acknowledge = () => resolve({ searchId: payload.searchId, mode: 'global' }); })
    : (cancelled.push(payload.searchId), Promise.resolve({ cancelled: true }));
  const pending = api.beginMatchmaking('science', ['physics'], false).catch(error => error);
  const id = api.logicalSearchId;
  await api.cancelMatchmaking();
  acknowledge();
  assert.match((await pending).message, /superseded/);
  assert.deepEqual(cancelled, [id, id]);
  assert.equal(api.logicalSearchId, null);
});

test('reload restores this tab search for cancellation without claiming another account',async()=>{
 const values=new Map(),sessionStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const first=fixture({sessionStorage});
 const search=await first.api.beginMatchmaking('science',['physics'],false);
 const reloaded=fixture({sessionStorage}),calls=[];
 reloaded.api.rpc=async(name,payload)=>{calls.push([name,payload]);return {cancelled:true};};
 reloaded.api.session={user_id:'different-account',isexpired:()=>false};
 await reloaded.api.cancelMatchmaking();assert.equal(calls.length,0);
 reloaded.api.session={user_id:'player-one',isexpired:()=>false};
 await reloaded.api.cancelMatchmaking();
 assert.equal(calls[0][1].searchId,search.searchId);
 assert.equal(values.has('iqb:search:player-one'),false);
});
test('cancelling an unacknowledged replacement also cancels its previous search after reload',async()=>{
 const values=new Map(),sessionStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const {api}=fixture({sessionStorage});const original=await api.beginMatchmaking('science',['physics'],false);
 let acknowledge;api.rpc=()=>new Promise(r=>acknowledge=r);
 const replacement=api.beginMatchmaking('science',['biology'],false);
 const id=api.logicalSearchId;
 const reloaded=fixture({sessionStorage}),cancelled=[];
 reloaded.api.rpc=async(name,payload)=>{cancelled.push(payload.searchId);return {cancelled:true};};
 await reloaded.api.cancelMatchmaking();
 assert.deepEqual(cancelled,[id,original.searchId]);
 acknowledge({searchId:id});await replacement;
});
test('same-tab cancellation cleans both sides of an in-flight replacement',async()=>{
 const {api}=fixture();const original=await api.beginMatchmaking('science',['physics'],false);
 let acknowledge;const cancelled=[];
 api.rpc=(name,payload)=>name==='begin_matchmaking'?new Promise(r=>acknowledge=r):(cancelled.push(payload.searchId),Promise.resolve({cancelled:true}));
 const replacement=api.beginMatchmaking('science',['biology'],false).catch(error=>error);
 const id=api.logicalSearchId;await api.cancelMatchmaking();
 assert.deepEqual(cancelled,[id,original.searchId]);
 acknowledge({searchId:id});assert.match((await replacement).message,/superseded/);
 assert.equal(api.logicalSearchId,null);
});
test('an unconfirmed cancellation retains ownership and cannot authorize a new game',async()=>{
 const {api}=fixture();await api.beginMatchmaking('science',[],true);const id=api.logicalSearchId;
 api.rpc=async()=>({cancelled:false});
 await assert.rejects(api.cancelMatchmaking(),/could not be confirmed/);
 assert.equal(api.logicalSearchId,id);
});
test('cancellation acknowledgement cannot clear a new account search',async()=>{
 const {api}=fixture();await api.beginMatchmaking('science',[],true);
 let resolve;api.rpc=()=>new Promise(r=>resolve=r);
 const cancelled=api.cancelMatchmaking();
 api.session={user_id:'new-account',isexpired:()=>false};
 api.logicalSearchId='new-account-search';api.logicalSearchOwner='new-account';
 resolve({cancelled:true});await assert.rejects(cancelled,/session changed/);
 assert.equal(api.logicalSearchId,'new-account-search');
});
test('a lost logical-search acknowledgement retries the same identity, while a rejected replacement preserves its previous owner', async()=>{
 const {api}=fixture();const calls=[];let first=true;
 api.rpc=async(name,payload)=>{calls.push(payload);if(first){first=false;throw Error('Network request failed');}return {searchId:payload.searchId,mode:'global'};};
 const started=await api.beginMatchmaking('science',['physics'],false);
 assert.equal(calls.length,2);assert.equal(calls[0].searchId,calls[1].searchId);
 api.rpc=async()=>{throw Error('Selected topic is unavailable');};
 await assert.rejects(api.beginMatchmaking('science',['missing'],false),/unavailable/);
 assert.equal(api.logicalSearchId,started.searchId);
});

test('a dropped cancel request retires the socket ticket before retrying the same logical search', async () => {
  const {api,sockets}=fixture();
  const connecting=api.connect();await flush();sockets[0].resolve();await connecting;
  const operations=[];
  sockets[0].addMatchmaker=async()=>({ticket:'withdraw-now'});
  sockets[0].removeMatchmaker=async id=>operations.push(['remove',id]);
  await api.findMatch('science');
  const searchId=api.logicalSearchId;
  api.rpc=async(id,payload)=>{
    operations.push([id,payload.searchId]);
    if(operations.length===1) throw new Error('Failed to fetch');
    return {cancelled:true};
  };
  await api.cancelMatchmaking();
  assert.deepEqual(operations,[['cancel_matchmaking',searchId],['remove','withdraw-now'],['cancel_matchmaking',searchId]]);
  assert.equal(api.currentMatchmakerTicket,null);
  assert.equal(api.logicalSearchId,null);
  assert.equal(api.isInMatchmaking(),false);
});

test('two lost cancellation requests preserve the identity for Retry but leave no eligible ticket', async () => {
  const {api,sockets}=fixture();
  const connecting=api.connect();await flush();sockets[0].resolve();await connecting;
  const removed=[];
  sockets[0].addMatchmaker=async()=>({ticket:'withdraw-now'});
  sockets[0].removeMatchmaker=async id=>removed.push(id);
  await api.findMatch('science');
  const searchId=api.logicalSearchId;
  api.rpc=async()=>{throw new Error('Failed to fetch')};
  await assert.rejects(api.cancelMatchmaking(),/fetch/);
  assert.deepEqual(removed,['withdraw-now']);
  assert.equal(api.currentMatchmakerTicket,null);
  assert.equal(api.logicalSearchId,searchId);
  api.rpc=async(id,payload)=>{
    assert.equal(id,'cancel_matchmaking');assert.equal(payload.searchId,searchId);
    return {matchId:'committed-before-withdrawal'};
  };
  assert.equal((await api.cancelMatchmaking()).matchId,'committed-before-withdrawal');
});
