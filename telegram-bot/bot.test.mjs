import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyboardHandler } from './handler.mjs';
import { config, defaults, identity, message } from './menu.mjs';
import { profile, updateProfile } from './configure.mjs';
import { consume } from './worker.mjs';
import { telegram, BotError } from './api.mjs';

const botId = 500100110;
const user = { id: 8999901, first_name: 'A & <B>', language_code: 'en-US' };
const bot = { id: botId, username: identity.username, is_bot: true, has_main_web_app: true };
const chat = { id: user.id, type: 'private' };
const command = (text) => ({ message: { date: 400, text, from: user, chat } });
const press = (key) => ({
  callback_query: {
    id: 'tap',
    data: 'bk:' + key,
    from: user,
    message: { from: bot, chat, date: 1, message_id: 41, photo: [{}] },
  },
});
function fixture(options = {}) {
  const calls = [],
    changes = [];
  const call = async (method, data, upload) => {
    calls.push({ method, data, upload });
    if (method === 'sendPhoto') return { photo: [{ file_id: 'cached' }] };
  };
  const preferences = async (id, lang, action) => {
    changes.push({ id, lang, action });
    return { ...defaults, lang: action === 'lang:uz' ? 'uz' : lang, linked: true };
  };
  const handle = keyboardHandler({ call, preferences, botId, ...options });
  return { handle, calls, changes };
}

test('private /start escapes names, uploads once and uses localized native buttons', async () => {
  const { handle, calls } = fixture();
  await handle(command('/start menu'));
  assert.deepEqual(
    calls.map((x) => x.method),
    ['sendPhoto', 'setChatMenuButton'],
  );
  assert.ok(calls[0].data.caption.includes('A &amp; &lt;B&gt;'));
  assert.equal(calls[0].upload.file, 'welcome.jpg');
  assert.equal(calls[0].data.chat_id, user.id);
  const keys = calls[0].data.reply_markup.inline_keyboard.flat();
  assert.equal(keys[0].style, 'success');
  assert.equal(keys[1].style, 'primary');
  assert.equal(keys[0].web_app.url, config('en').menu_button.web_app.url);
  await handle(command('/start@english_quizzy_bot'));
  assert.equal(calls[2].data.photo, 'cached');
  await handle(press('lang:uz'));
  assert.equal(calls.at(-1).data.menu_button.text, 'O‘ynash');
  assert.equal(calls.at(-2).method, 'editMessageCaption');
});

test('ignores groups, forwarded identities, other bots, ordinary text and unsafe callback data', async () => {
  const { handle, calls, changes } = fixture();
  for (const extra of [
    { chat: { ...chat, type: 'group' } },
    { from: { ...user, is_bot: true } },
    { from: { ...user, id: user.id + 1 } },
    { business_connection_id: 'other' },
  ])
    await handle({ message: { ...command('/start').message, ...extra } });
  for (const text of ['hello', '/start@another_bot']) await handle(command(text));
  for (const key of ['set:admin:1', 'hour:quietHoursEnd:24', 'lang:en/', '__proto__'])
    await handle(press(key));
  const spoofed = press('pause');
  spoofed.callback_query.message.from = user;
  await handle(spoofed);
  assert.equal(changes.length, 0);
  assert.ok(calls.every((x) => x.method === 'answerCallbackQuery'));
});

test('category changes are explicit and a notification action leaves the event intact', async () => {
  const { handle, calls, changes } = fixture();
  for (let n = 0; n < 2; n++) await handle(press('set:challengeNotification:0'));
  assert.deepEqual(
    changes.map((x) => x.action),
    ['set:challengeNotification:0', 'set:challengeNotification:0'],
  );
  await handle(press('alert-pause'));
  assert.equal(changes.at(-1).action, 'pause');
  assert.equal(calls.at(-1).method, 'sendMessage');
  assert.equal(calls.at(-1).data.chat_id, user.id);
  assert.equal(
    calls
      .at(-1)
      .data.reply_markup.inline_keyboard.flat()
      .find((k) => k.callback_data === 'bk:set:pushNotifications:0').style,
    'danger',
  );
});

test('unlinked chats cannot see fake switches and service outages never confirm writes', async () => {
  const { handle, calls } = fixture({ preferences: async () => ({ linked: false, lang: 'uz' }) });
  await handle(command('/notifications'));
  assert.equal(
    calls[0].data.reply_markup.inline_keyboard.flat().some((k) => k.callback_data?.startsWith('bk:set')),
    false,
  );
  const outage = fixture({
    preferences: async () => {
      throw new Error();
    },
    warn: () => {},
  });
  await outage.handle(press('resume'));
  assert.equal(outage.calls.length, 1);
  assert.match(outage.calls[0].data.text, /unavailable/);
  await outage.handle(command('/start'));
  assert.equal(outage.calls[1].method, 'sendPhoto');
});

test('a rejected image falls back to text but an ambiguous send never duplicates', async () => {
  for (const code of [400, 0]) {
    const seen = [];
    const { handle } = fixture({
      call: async (method) => {
        seen.push(method);
        if (method === 'sendPhoto') throw new BotError(method, code);
      },
    });
    if (code === 400) {
      await handle(command('/start'));
      assert.ok(seen.includes('sendMessage'));
    } else {
      await assert.rejects(handle(command('/start')));
      assert.deepEqual(seen, ['sendPhoto']);
    }
  }
});

test('all keyboards fit Telegram limits and all callbacks are dispatched', async () => {
  for (const lang of ['uz', 'en']) {
    const views = [...config(lang).commands.map((c) => c.command), 'quiet', 'language'];
    for (const view of views)
      for (const enabled of [false, true]) {
        const model = message(view, {
          ...defaults,
          lang,
          pushNotifications: enabled,
          quietHoursEnabled: enabled,
        });
        assert.ok(model.title.length + model.body.length < 1000);
        for (const key of model.reply_markup.inline_keyboard.flat()) {
          assert.equal(Boolean(key.web_app) + Boolean(key.callback_data), 1);
          if (key.web_app) assert.equal(new URL(key.web_app.url).origin, 'https://app.quizupuz.chat');
          else {
            assert.ok(Buffer.byteLength(key.callback_data) <= 64);
            const { calls, handle } = fixture();
            await handle(press(key.callback_data.slice(3)));
            assert.equal(calls[0].method, 'answerCallbackQuery');
            if (key.callback_data !== 'bk:clock') assert.equal(calls[1].method, 'editMessageCaption');
          }
        }
      }
  }
});

test('snapshot and profile updates operate only on private chat scopes and never send', async () => {
  const calls = [];
  const call = async (method, data = {}) => {
    calls.push(method);
    if (method.includes('Commands')) assert.deepEqual(data.scope, { type: 'all_private_chats' });
    if (method === 'getMyCommands') return [];
    return {};
  };
  const current = await profile(call);
  const target = {
    name: identity.name,
    menu_button: config('uz').menu_button,
    translations: ['', 'uz', 'en'].map((language_code) => ({
      ...config(language_code || 'uz'),
      language_code,
    })),
  };
  await updateProfile(call, current, target);
  assert.ok(calls.every((m) => /^(get|set)My|^(get|set)ChatMenuButton/.test(m)));
  assert.equal(calls.filter((m) => m === 'setMyCommands').length, 3);
});

test('Telegram transport sends valid photo multipart and conceals rejection details', async () => {
  const call = telegram('1234:private', async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.body.get('avatar').type, 'image/jpeg');
    assert.ok(options.body.get('avatar').size > 100);
    assert.deepEqual(JSON.parse(options.body.get('photo')), { type: 'static', photo: 'attach://avatar' });
    return Response.json({
      ok: false,
      error_code: 429,
      parameters: { retry_after: 2 },
      description: 'private',
    });
  });
  await assert.rejects(
    call(
      'setMyProfilePhoto',
      { photo: { type: 'static', photo: 'attach://avatar' } },
      { key: 'avatar', file: 'avatar.jpg' },
    ),
    (e) => e.retryAfter === 2 && !String(e).includes('private'),
  );
});

async function isolated(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bk-bot-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, now: () => 300000, settings: async () => ({ ...defaults, linked: true }) };
}
test('worker skips historical /start and duplicate updates, resumes durably after restart', async (t) => {
  const env = await isolated(t);
  let polls = 0,
    replies = 0;
  const call = async (method, data) => {
    if (method === 'getMe') return bot;
    if (method === 'getWebhookInfo') return { url: '' };
    if (method === 'getUpdates') {
      if (++polls === 2) {
        assert.equal(data.offset, 23);
        return [];
      }
      return [
        { update_id: 21, message: { ...command('/start').message, date: 200 } },
        { update_id: 22, ...command('/play') },
        { update_id: 22, ...command('/play') },
      ];
    }
    if (method === 'sendMessage') replies++;
  };
  await consume({ ...env, call, stopped: () => replies > 0 });
  await consume({ ...env, call, stopped: () => polls === 2 });
  assert.equal(replies, 1);
});
test('worker locks on a webhook or a polling conflict and refuses to compete on restart', async (t) => {
  for (const webhook of [true, false]) {
    const env = await isolated(t);
    let polls = 0;
    const call = async (method) => {
      if (method === 'getMe') return bot;
      if (method === 'getWebhookInfo') return { url: webhook ? 'https://example.org' : '' };
      if (method === 'getUpdates') {
        polls++;
        throw new BotError(method, 409);
      }
    };
    assert.equal(await consume({ ...env, call }), 'conflict');
    assert.equal(await consume({ ...env, call }), 'conflict');
    assert.equal(polls, webhook ? 0 : 1);
  }
});
