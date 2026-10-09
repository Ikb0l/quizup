const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { test } = require('node:test'), ts = require('typescript'), zustand = require('zustand');
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/stores/seasonRewardRevealStore.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const id = n => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
const item = n => ({ receiptId: id(n), instanceId: 'season:fixture:' + n, state: 'granted', grantedAtMs: 1900000000000 });
const response = items => ({ schemaVersion: 1, items, hasMore: false });
function fixture(handler, storage = new Map()) {
  const calls = [], exports = {};
  vm.runInNewContext(compiled, { exports, Date, Number, Map, Set, Error, Promise, localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) }, require: key => key === 'zustand' ? zustand : { default: { rpc: (...args) => { calls.push(args); return handler(...args); } } } });
  const store = exports.useSeasonRewardRevealStore; store.getState().setOwner('A'); return { store, calls, storage };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('offline dismissal survives reload and acknowledges once on recovery', async () => {
  let offline = true; const acknowledged = new Set();
  const handler = async (rpc,payload) => { if (rpc.startsWith('ack_')) { if (offline) throw Error('offline'); acknowledged.add(payload.receiptId); return { acknowledged: true, receiptId: payload.receiptId }; } return response(acknowledged.size ? [] : [item(1)]); };
  const a = fixture(handler); await a.store.getState().refresh(); await a.store.getState().dismiss([id(1)]);
  assert.equal(a.store.getState().items.length, 0); assert.equal(a.storage.size, 1);
  const b = fixture(handler, a.storage); await b.store.getState().refresh(); assert.equal(b.store.getState().items.length, 0);
  offline = false; await b.store.getState().refresh(); await b.store.getState().refresh();
  assert.equal(acknowledged.size, 1); assert.equal(b.storage.size, 0); assert.equal(b.calls.filter(([rpc]) => rpc.startsWith('ack_')).length, 2);
});
test('late reads and acknowledgements cannot cross accounts', async () => {
  let resolve; const pending = new Promise(r => resolve = r);
  const a = fixture(() => pending); const read = a.store.getState().refresh(); await tick(); a.store.getState().setOwner('B'); resolve(response([item(1)])); await read;
  assert.equal(a.store.getState().ownerId, 'B'); assert.equal(a.store.getState().items.length, 0);
});
test('concurrent wake events coalesce and grants deduplicate, then revocation removes them', async () => {
  let resolve, count = 0; const pending = new Promise(r => resolve = r);
  const a = fixture(() => ++count === 1 ? pending : response([]));
  const first = a.store.getState().refresh(); await tick(); for (let i=0;i<10;i++) void a.store.getState().refresh();
  assert.equal(count, 1); resolve(response([item(1),item(1)])); await first; await tick(); assert.equal(count, 2); assert.equal(a.store.getState().items.length, 0);
  const b = fixture(() => response([item(1),item(1)])); await b.store.getState().refresh(); assert.equal(b.store.getState().items.length, 1);
});
test('invalid or failed grant responses never create a celebration', async () => {
  for (const value of [response([{...item(1),state:'pending'}]), response([{...item(1),receiptId:'invalid'}]), {schemaVersion:2,items:[],hasMore:false}]) { const a=fixture(()=>value); await a.store.getState().refresh(); assert.equal(a.store.getState().items.length,0); assert.equal(a.store.getState().error,true); }
});

test('a late acknowledgement cannot clear another account’s pending receipt', async () => {
 let resolve; const pendingAck=new Promise(r=>resolve=r);
 const storage=new Map([['season-reveal-ack-v1:A',JSON.stringify([id(1)])],['season-reveal-ack-v1:B',JSON.stringify([id(2)])]]);
 const a=fixture(rpc=>rpc.startsWith('ack_')?pendingAck:response([]),storage);
 const first=a.store.getState().refresh(); await tick(); a.store.getState().setOwner('B'); resolve({acknowledged:true,receiptId:id(1)}); await first;
 assert.equal(storage.get('season-reveal-ack-v1:B'),JSON.stringify([id(2)])); assert.equal(a.store.getState().ownerId,'B'); assert.equal(a.store.getState().items.length,0);
});

test('acknowledging a bounded batch exposes the next unseen batch without repeating it',async()=>{
 const acknowledged=new Set();
 const a=fixture((rpc,p)=> { if(rpc.startsWith('ack_')) { acknowledged.add(p.receiptId); return {acknowledged:true,receiptId:p.receiptId}; } const items=Array.from({length:15},(_,i)=>item(i+1)).filter(i=>!acknowledged.has(i.receiptId)); return {...response(items.slice(0,12)),hasMore:items.length>12}; });
 await a.store.getState().refresh(); assert.equal(a.store.getState().items.length,12); assert.equal(a.store.getState().hasMore,true);
 await a.store.getState().dismiss(a.store.getState().items.map(i=>i.receiptId)); assert.equal(a.store.getState().items.length,3); assert.equal(a.store.getState().hasMore,false);
 assert.ok(a.store.getState().items.every(i=>!acknowledged.has(i.receiptId)));
});
