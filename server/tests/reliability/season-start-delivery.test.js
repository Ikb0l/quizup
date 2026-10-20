const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const telegram = require('../../build/telegram-bot.js');
const locks = require('../../build/main/runtime-locks.js');
const config = require('../../build/main/config.js');
const { dispatchNotificationCampaigns } = require('../../build/features/notification-campaigns.js');
const logger = { info() {}, debug() {}, warn() {}, error() {} };

function fixture(t, { outcome = 'sent', prefs = {}, linked = true, eligible = true, locale = 'en', lifecycle = 'active', enabled = true, current = true } = {}) {
  t.mock.method(locks, 'tryAcquireRuntimeLockWithRetry', () => ({ key: 'lock', owner: 'owner' }));
  t.mock.method(locks, 'refreshRuntimeLock', () => true);
  t.mock.method(locks, 'releaseRuntimeLock', () => {});
  t.mock.method(config, 'getDbConfig', (_nk, _logger, _key, fallback) => fallback);
  const state = { telegram: 'pending', campaign: 'pending', cooldown: false, inbox: 'sent' };
  const sends = [], sqlCalls = [], seasonId = randomUUID();
  t.mock.method(telegram, 'sendPushNotification', (...args) => {
    sends.push(args);
    args[9]({ status: outcome, ...(outcome === 'retry' ? { retryAfterSeconds: 7 } : {}) });
    return outcome === 'sent';
  });
  const nk = {
    uuidv4: randomUUID,
    storageRead: requests => requests[0].collection === 'settings' ? [{ value: prefs }]
      : linked ? [{ value: { telegramId: 42, language_code: locale } }] : [],
    notificationSend() { throw Error('The existing season inbox must not be sent again'); },
    sqlQuery(sql, args = []) {
      sqlCalls.push({ sql, args });
      if (sql.includes('FROM blocked_relationship_cleanup')) return [];
      if (sql.includes("lock_key='telegram_campaign_backoff'")) return state.cooldown ? [{}] : [];
      if (sql.startsWith('SELECT id,campaign_type')) return state.campaign === 'completed' ? [] : [{ id: 'campaign', campaign_type: 'season_start',
        payload_json: { seasonId, seasonName: { en: 'Learning season', uz: 'Bilim mavsumi' } }, action_url: '/season/' + seasonId }];
      if (sql.includes('s.lifecycle,ctl.delivery_enabled')) return [{ lifecycle, delivery_enabled: enabled, current }];
      if (sql.startsWith('WITH chosen')) return [{ id: 'campaign' }];
      if (sql.startsWith('SELECT user_id FROM notification_campaign_deliveries')) return ['pending', 'failed'].includes(state.telegram) ? [{ user_id: 'user' }] : [];
      if (sql.includes('season_account_eligible')) return [{ eligible }];
      if (sql.startsWith('WITH inserted')) {
        assert.equal(state.inbox, 'sent');
        assert.match(sql, /inbox_status IN\('pending','failed'\)/);
        return [];
      }
      if (sql.includes("SET telegram_status='uncertain'")) {
        if (state.telegram !== 'pending') return [];
        state.telegram = 'uncertain';
        return [{ user_id: 'user' }];
      }
      throw Error('Unexpected SQL: ' + sql);
    },
    sqlExec(sql, args) {
      sqlCalls.push({ sql, args });
      if (sql.includes("VALUES('telegram_campaign_backoff'")) { state.cooldown = true; return; }
      if (sql.includes("SET telegram_status='pending'")) { state.telegram = 'pending'; return; }
      if (sql.includes("SET telegram_status='sent'")) { state.telegram = 'sent'; return; }
      if (sql.includes("telegram_status='skipped'")) { state.telegram = 'skipped'; return; }
      if (sql.includes("telegram_status=CASE")) { state.telegram = 'skipped'; return; }
      if (sql.startsWith('UPDATE notification_campaigns')) { state.campaign = ['pending', 'failed'].includes(state.telegram) ? 'in_progress' : 'completed'; return; }
      throw Error('Unexpected SQL: ' + sql);
    },
  };
  return { nk, state, sends, sqlCalls, seasonId };
}

for (const locale of ['en', 'uz']) test('season bot delivery uses its original audience, localized copy and direct link: ' + locale, t => {
  const f = fixture(t, { locale });
  dispatchNotificationCampaigns(f.nk, logger);
  dispatchNotificationCampaigns(f.nk, logger);
  assert.equal(f.sends.length, 1);
  assert.equal(f.state.telegram, 'sent');
  assert.equal(f.sends[0][6], 'pushNotifications');
  assert.equal(f.sends[0][7], 's_' + f.seasonId);
  assert.equal(f.sends[0][8], locale);
  assert.match(f.sends[0][4], locale === 'uz' ? /Bilim mavsumi/ : /Learning season/);
  const select = f.sqlCalls.find(call => call.sql.startsWith('SELECT id,campaign_type')).sql;
  assert.match(select, /EXISTS\(SELECT 1 FROM notification_campaign_deliveries/,
    'a batch arriving during completion must remain discoverable');
});

test('season bot delivery respects opt-outs, quiet hours, missing Telegram links and account exclusion', t => {
  const hour = new Date().getUTCHours();
  for (const options of [{ prefs: { pushNotifications: false } }, { linked: false }, { eligible: false },
    { prefs: { quietHoursEnabled: true, quietHoursStart: hour, quietHoursEnd: (hour + 2) % 24 } }]) {
    const f = fixture(t, options);
    dispatchNotificationCampaigns(f.nk, logger);
    assert.equal(f.sends.length, 0);
    assert.equal(f.state.telegram, 'skipped');
    assert.equal(f.state.inbox, 'sent');
    t.mock.restoreAll();
  }
});

test('season delivery switch pauses queued pushes; ended or cancelled starts never send', t => {
  const paused = fixture(t, { enabled: false });
  dispatchNotificationCampaigns(paused.nk, logger);
  assert.equal(paused.sends.length, 0);
  assert.equal(paused.state.telegram, 'pending');
  t.mock.restoreAll();
  for (const options of [{ lifecycle: 'cancelled' }, { lifecycle: 'settling' }, { current: false }]) {
    const f = fixture(t, options);
    dispatchNotificationCampaigns(f.nk, logger);
    assert.equal(f.sends.length, 0);
    assert.equal(f.state.telegram, 'skipped');
    t.mock.restoreAll();
  }
});

test('season rate limits defer safely while ambiguous sends cannot duplicate', t => {
  const retry = fixture(t, { outcome: 'retry' });
  dispatchNotificationCampaigns(retry.nk, logger);
  assert.equal(retry.state.telegram, 'pending');
  assert.equal(retry.state.cooldown, true);
  dispatchNotificationCampaigns(retry.nk, logger);
  assert.equal(retry.sends.length, 1);
  t.mock.restoreAll();
  const unknown = fixture(t, { outcome: 'uncertain' });
  dispatchNotificationCampaigns(unknown.nk, logger);
  dispatchNotificationCampaigns(unknown.nk, logger);
  assert.equal(unknown.state.telegram, 'uncertain');
  assert.equal(unknown.sends.length, 1);
});
