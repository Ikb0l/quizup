const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTs } = require('./load-ts.cjs');
const { trackScreenScroll } = loadTs(__dirname + '/../src/lib/screen-scroll.ts');
function fixture() {
  const win = new EventTarget();
  win.document = Object.assign(new EventTarget(), { hidden: false });
  win.location = { hash: '#/activity' };
  let now = 0, serial = 0, index = 0;
  const timers = new Map(), entries = [{ data: { unrelated: 'kept' }, hash: win.location.hash }], writes = [];
  const visit = delta => { index = Math.min(entries.length - 1, Math.max(0, index + delta)); win.location.hash = entries[index].hash; win.dispatchEvent(new Event('popstate')); };
  win.history = {
    get state() { return entries[index].data; },
    replaceState(data, _unused, hash) { entries[index] = { data: structuredClone(data), hash: hash ?? entries[index].hash }; win.location.hash = entries[index].hash; writes.push(index); },
    pushState(data, _unused, hash) { entries.splice(index + 1); entries.push({ data: structuredClone(data), hash }); index++; win.location.hash = hash; },
    back() { visit(-1); }, forward() { visit(1); }, go(delta = 0) { visit(delta); },
  };
  win.setTimeout = (callback, delay) => { const id = ++serial; timers.set(id, { at: now + delay, callback }); return id; };
  win.clearTimeout = id => timers.delete(id);
  const tick = ms => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); } };
  const element = () => Object.assign(new EventTarget(), { scrollTop: 0 });
  const scroll = (el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')); };
  return { win, entries, writes, timers, tick, element, scroll, nativeBack: () => visit(-1) };
}

test('many scroll events coalesce and preserve unrelated history fields and the final position', () => {
  const f = fixture(), el = f.element(), stop = trackScreenScroll(el, 'feed', f.win);
  const startupWrites = f.writes.length;
  for (let i = 1; i <= 60; i++) f.scroll(el, i * 10);
  assert.equal(f.writes.length, startupWrites);
  f.tick(199); assert.equal(f.writes.length, startupWrites);
  f.tick(1); assert.equal(f.writes.length, startupWrites + 1);
  assert.equal(f.win.history.state.screenScroll.feed, 600);
  assert.equal(f.win.history.state.unrelated, 'kept');
  f.scroll(el, 625); stop();
  assert.equal(f.win.history.state.screenScroll.feed, 625);
  assert.equal(f.timers.size, 0);
});

test('immediate navigation flushes the outgoing entry and never writes onto the destination', () => {
  const f = fixture(), el = f.element(), stop = trackScreenScroll(el, 'feed', f.win);
  // Navigation can occur before a browser has dispatched its queued scroll event.
  el.scrollTop = 742;
  f.win.history.pushState({ discoveryNavigation: true }, '', '#/settings');
  assert.equal(f.entries[0].data.screenScroll.feed, 742);
  assert.equal(f.win.history.state.screenScroll, undefined);
  stop(); f.tick(1000);
  assert.equal(f.win.history.state.screenScroll, undefined);
  f.win.history.back();
  const restored = f.element(), stopRestored = trackScreenScroll(restored, 'feed', f.win);
  assert.equal(restored.scrollTop, 742); stopRestored();
});

test('state-only replacements retain freshly flushed scroll and their own changed fields', () => {
  const f = fixture(), el = f.element(), stop = trackScreenScroll(el, 'feed', f.win);
  f.scroll(el, 300);
  f.win.history.replaceState({ ...f.win.history.state, peopleView: { tab: 'friends', query: 'abc' } }, '');
  assert.equal(f.win.history.state.screenScroll.feed, 300);
  assert.equal(f.win.history.state.peopleView.query, 'abc');
  assert.equal(f.win.history.state.unrelated, 'kept'); stop();
});

test('native Back restores its unsaved position from the correct entry, then persists it for reload', () => {
  const f = fixture(), first = f.element(), stopFirst = trackScreenScroll(first, 'feed', f.win);
  f.scroll(first, 500); f.win.history.pushState({}, '', '#/settings'); stopFirst();
  const settings = f.element(), stopSettings = trackScreenScroll(settings, 'settings', f.win);
  f.scroll(settings, 222);
  // Browser UI bypasses JavaScript history.back wrappers.
  f.nativeBack(); stopSettings();
  assert.equal(f.win.history.state.screenScroll.feed, 500);
  const restored = f.element(), stopRestored = trackScreenScroll(restored, 'feed', f.win);
  assert.equal(restored.scrollTop, 500); stopRestored();
  f.win.history.forward();
  const returned = f.element(), stopReturned = trackScreenScroll(returned, 'settings', f.win);
  assert.equal(returned.scrollTop, 222);
  assert.equal(f.win.history.state.screenScroll.settings, 222); stopReturned();
});

test('hidden/pagehide flush immediately and scrollend saves a quiet tail without idle writes', () => {
  const f = fixture(), el = f.element(), stop = trackScreenScroll(el, 'feed', f.win);
  f.scroll(el, 99); el.dispatchEvent(new Event('scrollend'));
  f.tick(74); assert.equal(f.win.history.state.screenScroll, undefined);
  f.tick(1); assert.equal(f.win.history.state.screenScroll.feed, 99);
  f.scroll(el, 150); f.win.document.hidden = true; f.win.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.win.history.state.screenScroll.feed, 150);
  el.scrollTop = 190; f.win.dispatchEvent(new Event('pagehide'));
  assert.equal(f.win.history.state.screenScroll.feed, 190);
  const writes = f.writes.length;
  f.win.dispatchEvent(new Event('pagehide')); f.tick(1000); stop();
  assert.equal(f.writes.length, writes);
});

test('copied history state creates a new entry identity and independent scroll memory', () => {
  const f = fixture(), first = f.element(), stopFirst = trackScreenScroll(first, 'feed', f.win);
  f.scroll(first, 101); f.tick(200);
  const firstId = f.win.history.state.__quizupScrollEntry;
  f.win.history.pushState(f.win.history.state, '', '#/activity'); stopFirst();
  const second = f.element(), stopSecond = trackScreenScroll(second, 'feed', f.win);
  assert.notEqual(f.win.history.state.__quizupScrollEntry, firstId);
  f.scroll(second, 303); f.win.history.back(); stopSecond();
  const restored = f.element(), stopRestored = trackScreenScroll(restored, 'feed', f.win);
  assert.equal(restored.scrollTop, 101); stopRestored();
});

function delayedContent(f) {
  const observers = [];
  f.win.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  };
  const el = f.element(); el.children = [];
  let maximum = 0, top = 0;
  Object.defineProperty(el, 'scrollTop', { get: () => top, set: value => { top = Math.min(maximum, Math.max(0, value)); } });
  f.win.history.state.screenScroll = { feed: 430 };
  return { el, observers, grow() { maximum = 2000; for (const observer of observers) observer.callback(); } };
}

test('reload restoration waits for asynchronously loaded content instead of persisting a zero clamp', () => {
  const f = fixture(), content = delayedContent(f), stop = trackScreenScroll(content.el, 'feed', f.win);
  assert.equal(content.el.scrollTop, 0);
  content.el.dispatchEvent(new Event('scroll')); f.tick(500);
  assert.equal(f.win.history.state.screenScroll.feed, 430);
  content.grow();
  assert.equal(content.el.scrollTop, 430);
  assert.ok(content.observers.every(observer => observer.disconnected));
  stop();
});

test('user scrolling cancels delayed restoration so later content cannot jump over their position', () => {
  const f = fixture(), content = delayedContent(f), stop = trackScreenScroll(content.el, 'feed', f.win);
  content.el.dispatchEvent(new Event('wheel')); f.tick(200);
  assert.equal(f.win.history.state.screenScroll.feed, 0);
  content.grow(); assert.equal(content.el.scrollTop, 0);
  stop();
});


test('per-frame scrollend events stay batched while preserving the final position and navigation flush', () => {
  const f = fixture(), el = f.element(), stop = trackScreenScroll(el, 'feed', f.win);
  const startupWrites = f.writes.length;
  for (let frame = 1; frame <= 120; frame++) {
    f.scroll(el, frame * 10);
    el.dispatchEvent(new Event('scrollend'));
    f.tick(16);
  }
  const writesDuringScroll = f.writes.length - startupWrites;
  assert.ok(writesDuringScroll >= 8 && writesDuringScroll <= 10, `Expected bounded periodic writes, got ${writesDuringScroll}`);
  assert.notEqual(f.win.history.state.screenScroll.feed, 1200, 'The last frame waits for the quiet tail');
  f.tick(75);
  assert.equal(f.win.history.state.screenScroll.feed, 1200);
  assert.ok(f.writes.length - startupWrites <= 11, '120 scrollend events must not force 120 writes');
  f.scroll(el, 1220); el.dispatchEvent(new Event('scrollend'));
  f.win.history.pushState({}, '', '#/settings');
  assert.equal(f.entries[0].data.screenScroll.feed, 1220, 'Navigation must not wait for the quiet timer');
  stop(); f.tick(1000);
  assert.equal(f.win.history.state.screenScroll, undefined, 'No deferred write belongs to the destination');
  assert.equal(f.timers.size, 0);
});
