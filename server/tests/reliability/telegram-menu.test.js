const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcTelegramPreferences } = require('../../build/main/telegram-preferences');
const bot = require('../../build/telegram-bot');
const { shouldSendRealtimeNotification } = require('../../build/features/notifications');
const logger = { warn() {}, error() {}, debug() {} };

function fixture(stored = {}, lang = 'ru') {
  const sent = [];
  const values = { settings: stored, player_data: { telegramId: 125, languageCode: lang } };
  const nk = {
    storageRead: ([{ collection }]) =>
      values[collection] ? [{ value: values[collection], version: 'existing' }] : [],
    storageWrite: ([write]) => {
      values[write.collection] = write.value;
    },
    sqlQuery: (query, params) =>
      query.includes('verified_auth_identities')
        ? params[0] === 125
          ? [{ id: 'player' }]
          : []
        : [{ config_value: query.includes('deeplink') ? 'https://t.me/test?startapp={payload}' : 'fake' }],
    httpRequest(url, method, headers, body) {
      sent.push(JSON.parse(body));
      return { code: 200, body: '{"ok":true}' };
    },
  };
  const change = (action, chatId = 125) =>
    JSON.parse(
      rpcTelegramPreferences(
        { executionMode: 'rpc' },
        logger,
        nk,
        JSON.stringify({ chatId, action, language: lang }),
      ),
    );
  return { nk, change, sent, values };
}

test('bot language selection, event shortcuts, formatting and notification actions', () => {
  const { nk, change, sent } = fixture();
  assert.equal(bot.getUserLocale(nk, 'player'), 'uz');
  assert.equal(bot.getUserLocale(nk, 'player', false), 'en');
  assert.equal(change('lang:en').lang, 'en');
  bot.sendTournamentEventNotification(nk, logger, 'player', 'tournament_complete', {
    tournamentName: '<Math & logic>',
    tournamentId: 'abc',
  });
  assert.match(sent[0].text, /Tournament result/);
  assert.match(sent[0].text, /&lt;Math &amp; logic&gt;/);
  assert.doesNotMatch(sent[0].text, /#0/);
  const [event, buttons] = sent[0].reply_markup.inline_keyboard;
  assert.equal(event[0].url, 'https://t.me/test?startapp=t_abc');
  assert.equal(event[0].style, 'primary');
  assert.deepEqual(
    buttons.map((b) => b.callback_data),
    ['bk:alert-settings', 'bk:alert-pause'],
  );
  change('lang:uz');
  bot.NotificationHandlers.sendChallengeNotification(nk, logger, 'player', 'Ali');
  assert.match(sent[1].text, /Bellashuvga taklif/);
  assert.equal(sent[1].reply_markup.inline_keyboard[0][0].style, 'success');
});

test('pause affects Telegram only, master switch affects both and legacy values survive concurrent writes', () => {
  const { nk, change, values } = fixture({ matchFoundNotification: false, custom: 1 });
  const write = nk.storageWrite;
  let conflict = true;
  nk.storageWrite = (args) => {
    if (conflict) {
      conflict = false;
      values.settings.custom = 2;
      throw Error('simulated stale write');
    }
    write(args);
  };
  assert.equal(change('set:matchFoundNotification:1').tournamentNotification, false);
  assert.equal(values.settings.custom, 2);
  change('pause');
  assert.equal(bot.canSendPushNotification(nk, 'player'), false);
  assert.equal(shouldSendRealtimeNotification(nk, 'player', 'friend_challenge'), true);
  change('resume');
  assert.equal(bot.canSendPushNotification(nk, 'player'), true);
  change('set:pushNotifications:0');
  assert.equal(shouldSendRealtimeNotification(nk, 'player', 'friend_challenge'), false);
  assert.equal(bot.canSendPushNotification(nk, 'player'), false);
  assert.equal(change('set:pushNotifications:1', 126).linked, false);
  assert.equal(values.settings.pushNotifications, false);
  assert.throws(() => change('set:unknown:1'));
});
