const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('zustand');
const { loadTs } = require('./load-ts.cjs');

function fixture() {
  const auth = createStore(() => ({ user: { userId: 'one' }, isAuthenticated: true }));
  const calls = [];
  const cache = new Map([
    [require.resolve('../src/stores/authStore.ts'), { useAuthStore: auth }],
    [require.resolve('../src/shared/lib/nakama.ts'), { default: { rpc: (name, data) =>
      new Promise((resolve, reject) => calls.push({ name, data, resolve, reject })) } }],
  ]);
  const { useTopicFollowStore: store } = loadTs(require.resolve('../src/stores/topicFollowStore.ts'), cache);
  return { auth, calls, state: store.getState, store };
}

test('failed follow and unfollow retry the intended change, even across a background read', async () => {
  const { state, calls } = fixture();
  const loading = state().fetch();
  calls.shift().resolve({ topicIds: [] }); await loading;
  for (const following of [true, false]) {
    const writing = state().setFollowing('els90', following);
    calls.shift().reject(new Error('Temporary outage')); await writing;
    assert.equal(state().failedChanges[0].following, following);
    const background = state().fetch(true);
    calls.shift().resolve({ topicIds: following ? [] : ['els90'] }); await background;
    const retry = state().retry('els90');
    const action = calls.shift();
    assert.equal(action.name, 'set_topic_follow');
    assert.equal(action.data.topicId, 'els90');
    assert.equal(action.data.following, following);
    action.resolve({}); await retry;
    assert.equal(state().failedChanges.length, 0);
    assert.equal(state().topicIds.includes('els90'), following);
  }
});

test('an acknowledged read clears a lost write response and a stale session cannot retry it', async () => {
  const { state, auth, calls } = fixture();
  const initial = state().fetch(); calls.shift().resolve({ topicIds: [] }); await initial;
  const change = state().setFollowing('science', true);
  calls.shift().reject(new Error('Response lost')); await change;
  const refresh = state().fetch(true);
  calls.shift().resolve({ topicIds: ['science'] }); await refresh;
  assert.equal(state().failedChanges.length, 0);
  const previousChange = state().setFollowing('science', false);
  auth.setState({ user: { userId: 'two' } });
  calls.shift().reject(new Error('Old account')); await previousChange;
  await state().retry('science');
  assert.equal(calls.length, 0);
  assert.equal(state().topicIds.length, 0);
  assert.equal(state().failedChanges.length, 0);
});

test('fresh reads are reused, stale reads refresh and an unchanged response preserves identity', async () => {
  const { state, store, calls } = fixture();
  const initial = state().fetch(); calls.shift().resolve({ topicIds: ['science'] }); await initial;
  const before = state().topicIds;
  await state().fetch();
  assert.equal(calls.length, 0);
  store.setState({ lastRead: Date.now() - 60_000 });
  const refresh = state().fetch(); await state().fetch(true);
  assert.equal(calls.length, 1);
  calls.shift().resolve({ topicIds: ['science'] }); await refresh;
  assert.equal(state().topicIds, before);
  const failed = state().fetch(true); calls.shift().reject(new Error('Offline')); await failed;
  assert.equal(state().error, true);
  const retry = state().retry(); const call = calls.shift();
  assert.equal(call.name, 'get_topic_follows');
  call.resolve({ topicIds: ['science', 'geography'] }); await retry;
  assert.equal(state().topicIds.length, 2);
});
