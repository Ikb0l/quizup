const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { create } = require('zustand');

test('public profile caches survive presence and identical polling but invalidate on access changes', () => {
  const friends = create(() => ({ friends: [{ id: 'a', online: false }, { id: 'b', online: false }], blockedUsers: [{ id: 'blocked' }] }));
  let invalidations = 0;
  const progression = create(() => ({ snapshot: null, setOwner() {}, refresh() {}, invalidatePublic() { invalidations++; } }));
  const effects = [], cleanups = [], exports = {};
  const events = { addEventListener() {}, removeEventListener() {} };
  const compiled = ts.transpileModule(fs.readFileSync(require.resolve('../src/hooks/useProgressionSync.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(compiled, { exports, setTimeout, clearTimeout, window: events, document: { ...events, hidden: false }, require(id) {
    if (id === 'react') return { useEffect(effect) { effects.push(effect); } };
    if (id.includes('friendsStore')) return { useFriendsStore: friends };
    if (id.includes('progressionStore')) return { useProgressionStore: Object.assign(selector => selector(progression.getState()), progression) };
    if (id.includes('nakama')) return { default: { onConnectionStateChange() { return () => {}; } } };
    throw new Error(id);
  } });
  exports.useProgressionSync('viewer'); effects.forEach(effect => cleanups.push(effect()));
  const baseline = invalidations;
  friends.setState({ friends: [{ id: 'b', online: true }, { id: 'a', online: false }], blockedUsers: [{ id: 'blocked' }] });
  assert.equal(invalidations, baseline, 'reordering, presence and equal polling are not privacy changes');
  friends.setState({ friends: [{ id: 'a' }] }); assert.equal(invalidations, baseline + 1);
  friends.setState({ friends: [{ id: 'a' }, { id: 'c' }] }); assert.equal(invalidations, baseline + 2);
  friends.setState({ blockedUsers: [{ id: 'blocked' }, { id: 'c' }] }); assert.equal(invalidations, baseline + 3);
  friends.setState({ blockedUsers: [] }); assert.equal(invalidations, baseline + 4);
  cleanups.forEach(cleanup => cleanup?.());
});
