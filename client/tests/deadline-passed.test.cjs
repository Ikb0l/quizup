const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function clock(deadline) {
  let now = 1000, nextId = 0, notifications = 0, subscribe, snapshot;
  const timers = new Map(), events = new Map(), exports = {};
  const target = {
    addEventListener(name, fn) { events.set(name, fn); },
    removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/hooks/useDeadlinePassed.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, Date: { now: () => now }, document: target, window: target,
    setTimeout(fn, delay) { const id = ++nextId; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    require(id) {
      assert.equal(id, 'react');
      return { useCallback: fn => fn, useSyncExternalStore(sub, get) { subscribe = sub; snapshot = get; return get(); } };
    },
  });
  const initial = exports.useDeadlinePassed(deadline);
  const stop = subscribe(() => { notifications++; });
  return {
    initial, timers, events, stop, snapshot,
    now(value) { now = value; },
    fire() { const [id, timer] = timers.entries().next().value; timers.delete(id); timer.fn(); },
    get notifications() { return notifications; },
  };
}

test('a rematch deadline gets one boundary timer, expires exactly, and cleans up', () => {
  const c = clock(11000);
  assert.equal(c.initial, false);
  assert.deepEqual([...c.timers.values()].map(t => t.delay), [10000]);
  c.now(10999); assert.equal(c.snapshot(), false);
  c.now(11000); c.fire();
  assert.equal(c.snapshot(), true);
  assert.equal(c.timers.size, 0);
  c.stop(); assert.equal(c.events.size, 0);
});

test('disabled and already expired deadlines do not create periodic timers', () => {
  for (const deadline of [null, NaN, Infinity]) {
    const disabled = clock(deadline);
    assert.equal(disabled.initial, true);
    assert.equal(disabled.events.size, 0);
    assert.equal(disabled.timers.size, 0);
  }
  const expired = clock(999);
  assert.equal(expired.initial, true);
  assert.equal(expired.timers.size, 0);
  expired.stop();
});

test('resume and clock rollback recompute the deadline instead of drifting', () => {
  const c = clock(11000);
  c.now(500); c.fire();
  assert.equal(c.snapshot(), false);
  assert.deepEqual([...c.timers.values()].map(t => t.delay), [10500]);
  c.now(12000); c.events.get('visibilitychange')();
  assert.equal(c.snapshot(), true);
  assert.equal(c.timers.size, 0);
  c.now(8000); c.events.get('pageshow')();
  assert.equal(c.snapshot(), false);
  assert.deepEqual([...c.timers.values()].map(t => t.delay), [3000]);
  c.stop(); assert.equal(c.timers.size, 0);
});

test('long deadlines cannot overflow the browser timer', () => {
  const c = clock(3_000_001_000);
  assert.deepEqual([...c.timers.values()].map(t => t.delay), [2_147_483_647]);
  c.stop();
});
