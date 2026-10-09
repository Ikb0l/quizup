const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const compile = file => ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8').replaceAll('import.meta.env', "({ VITE_NAKAMA_KEY: 'test-key' })"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const storeCode = compile('../src/stores/authStore.ts');
const apiCode = compile('../src/shared/lib/nakama.ts');
const storage = () => { const values = new Map(); return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }; };
function fixture(overrides = {}, provider = 'web') {
  const exports = {}, localStorage = storage();
  localStorage.setItem('auth_provider', provider);
  const clears = [];
  const pageClears = [];
  const api = {
    hasStoredWebSession: () => provider === 'web', hasStoredTelegramSession: () => provider === 'telegram',
    restoreWebSession: async () => true, restoreTelegramWebSession: async () => true, getStoredTelegramId: () => 123,
    clearWebSession: () => clears.push('web'), clearTelegramWebSession: () => clears.push('telegram'),
    connect: async () => {}, rpc: async () => ({ userId: 'current', username: 'current', globalMmr: { mmr: 1000 } }),
    ...overrides,
  };
  vm.runInNewContext(storeCode, { exports, Error, localStorage, console: { error() {} }, require(id) {
    if (id === 'zustand') return zustand;
    if (id === 'zustand/middleware') return { persist: config => config };
    if (id.includes('nakama')) return { nakama: api, isAuthenticationRejected: error => [401, 403].includes(error?.status) };
    if (id.includes('seasonStore')) return { useSeasonStore: { getState: () => ({ setOwner() {} }) } };
    if (id.includes('championshipStore')) return { useChampionshipStore: { getState: () => ({ bind() {} }) }, useChampionshipHonorsStore: { getState: () => ({ setOwner() {} }) } };
    if (id.includes('tournamentStore')) return { useTournamentStore: { getState: () => ({ reset() {} }) } };
    if (id.includes('profileStore')) return { useProfileStore: { getState: () => ({ clearProfile() { pageClears.push('profile'); } }) } };
    if (id.includes('leaderboardStore')) return { useLeaderboardStore: { getState: () => ({ reset() { pageClears.push('leaderboard'); } }) } };
    if (id.includes('telegram')) return { telegram: {} };
    throw new Error(id);
  } });
  const store = exports.useAuthStore;
  store.setState({ user: { userId: 'cached-user' } });
  pageClears.length = 0;
  return { store, api, clears, pageClears, localStorage };
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
test('cached profile and rankings survive routine auth updates but clear on logout and account replacement', () => {
  const { store, pageClears } = fixture();
  store.setState({ isAuthenticated: true, isConnected: true });
  assert.deepEqual(pageClears, []);
  store.setState({ isAuthenticated: false });
  assert.deepEqual(pageClears, ['profile', 'leaderboard']);
  pageClears.length = 0;
  store.setState({ user: { userId: 'replacement' }, isAuthenticated: true });
  assert.deepEqual(pageClears, ['profile', 'leaderboard']);
});
test('a delayed login cannot restore the account after logout', async () => {
  const old = deferred();
  const {store} = fixture({loginWeb: () => old.promise, logoutWeb: async () => {}, disconnect() {} });
  store.setState({isAuthenticated:true,authProvider:'web'});
  const login = store.getState().webLogin('old','secret');
  await store.getState().logout();
  old.resolve({userId:'old',username:'old',globalMmr:{mmr:1000}});
  await login;
  assert.equal(store.getState().isAuthenticated,false);
  assert.equal(store.getState().user,null);
});
test('storage failures cannot interrupt local login or logout state', async () => {
  const {store,localStorage} = fixture({loginWeb:async()=>({userId:'user',username:'user',globalMmr:{mmr:1000}}),
    logoutWeb:async()=>{},disconnect(){} });
  localStorage.setItem = () => { throw new Error('Storage denied'); };
  await store.getState().webLogin('user','secret');
  assert.equal(store.getState().isAuthenticated,true);
  localStorage.removeItem = () => { throw new Error('Storage denied'); };
  await store.getState().logout();
  assert.equal(store.getState().isAuthenticated,false);
  assert.equal(store.getState().user,null);
});
test('an earlier account referral response cannot populate a replacement account', async () => {
  const old = deferred();
  const {store} = fixture({getMyReferralCode:()=>old.promise});
  store.setState({user:{userId:'A'},isAuthenticated:true});
  const loading=store.getState().fetchMyReferralCode();
  store.setState({user:{userId:'B'},myReferralCode:null});
  old.resolve({code:'A-CODE'});await loading;
  assert.equal(store.getState().myReferralCode,null);
});
for (const provider of ['web', 'telegram']) {
  test(provider + ' restoration preserves saved credentials during network failure, then retries', async () => {
    const { store, api, clears } = fixture({ rpc: async () => { throw new Error('Failed to fetch'); } }, provider);
    await assert.rejects(store.getState().checkStoredSession(), /Failed to fetch/);
    assert.deepEqual(clears, []);
    assert.equal(store.getState().isAuthenticated, false);
    assert.equal(store.getState().isLoading, false);
    api.rpc = async () => ({ userId: 'current', username: 'current', globalMmr: { mmr: 1000 } });
    assert.equal(await store.getState().checkStoredSession(), true);
    assert.equal(store.getState().user.userId, 'current');
    assert.equal(store.getState().isConnected, true);
  });
  test(provider + ' rejected session returns to login and clears cached identity', async () => {
    const { store, clears } = fixture({ rpc: async () => { throw Object.assign(new Error('Unauthenticated'), { status: 401 }); } }, provider);
    assert.equal(await store.getState().checkStoredSession(), false);
    assert.deepEqual(clears, [provider]);
    assert.equal(store.getState().user, null);
    assert.equal(store.getState().isAuthenticated, false);
  });
}
function apiFixture(refresh) {
  const exports = {}, localStorage = storage();
  for (const key of ['web_auth_token', 'web_session_token', 'web_session_refresh', 'telegram_session_token', 'telegram_session_refresh']) localStorage.setItem(key, key);
  class Client { sessionRefresh = refresh; }
  const Session = { restore: token => {
    if (token === 'malformed') throw new Error('jwt is not valid');
    return { token, isexpired: () => true, isrefreshexpired: () => false };
  } };
  vm.runInNewContext(apiCode, { exports, Error, Response, URLSearchParams, TextEncoder, TextDecoder, localStorage, console: { warn() {} }, setTimeout, clearTimeout, require: () => ({ Client, Session }) });
  return { api: exports.default, localStorage };
}
for (const provider of ['Web', 'TelegramWeb']) {
  const tokenKey = provider === 'Web' ? 'web_session_token' : 'telegram_session_token';
  test(provider + ' expired access token preserves refresh credentials after a network error', async () => {
    const { api, localStorage } = apiFixture(async () => { throw new Error('Failed to fetch'); });
    await assert.rejects(api['restore' + provider + 'Session'](), /Failed to fetch/);
    assert.ok(localStorage.getItem(tokenKey));
  });
  test(provider + ' rejected or malformed tokens are removed', async () => {
    const { api, localStorage } = apiFixture(async () => { throw new Response('', { status: 401 }); });
    assert.equal(await api['restore' + provider + 'Session'](), false);
    assert.equal(localStorage.getItem(tokenKey), null);
    localStorage.setItem(tokenKey, 'malformed');
    localStorage.setItem('web_auth_token', 'test');
    assert.equal(await api['restore' + provider + 'Session'](), false);
    assert.equal(localStorage.getItem(tokenKey), null);
  });
}
