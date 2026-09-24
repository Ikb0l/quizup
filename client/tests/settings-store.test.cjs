const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const source = fs.readFileSync(require.resolve('../src/stores/settingsStore.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function fixture(rpc) {
  const exports = {}; let owner = 'A';
  vm.runInNewContext(compiled, { exports, console: { warn() {} }, require(id) {
    if (id === 'zustand') return zustand;
    if (id === 'zustand/middleware') return { persist: config => config };
    if (id.includes('/nakama')) return { default: { rpc } };
    if (id.includes('/authStore')) return { useAuthStore: { getState: () => ({ user: owner ? { userId: owner } : null }) } };
    if (id.includes('/profileStore')) return { useProfileStore: { getState: () => ({}) } };
    if (id.includes('/i18n')) return { changeLanguage() {} };
    if (id.includes('/notifications')) return { requestNotificationPermission: async () => {} };
    throw new Error(id);
  } });
  return { store: exports.useSettingsStore, setOwner: value => { owner = value; exports.useSettingsStore.getState().setNotificationOwner(value); } };
}
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
test('an old account save cannot block a new owner load or set its error', async () => {
  const old = deferred();
  const context = fixture((id, payload) => id === 'update_notification_preferences' ? old.promise
    : Promise.resolve({ stored: true, preferences: { challengeNotification: false } }));
  context.setOwner('A');
  const saving = context.store.getState().saveNotificationPreferences({ challengeNotification: false });
  context.setOwner('B');
  await context.store.getState().syncNotificationPreferences();
  old.reject(new Error('Old save failed')); await saving;
  assert.equal(context.store.getState().settings.challengeNotification, false);
  assert.equal(context.store.getState().notificationSaving, false);
  assert.equal(context.store.getState().notificationError, false);
});
test('a new owner without stored preferences starts from explicit defaults', async () => {
  const writes = [];
  const context = fixture((id, payload) => id === 'get_notification_preferences'
    ? Promise.resolve({ stored: false }) : (writes.push(payload), Promise.resolve({})));
  context.setOwner('A');
  context.store.setState({ settings: { ...context.store.getState().settings, challengeNotification: false } });
  context.setOwner('B');
  assert.equal(context.store.getState().settings.challengeNotification, true);
  await context.store.getState().syncNotificationPreferences();
  assert.equal(writes[0].challengeNotification, true);
});
