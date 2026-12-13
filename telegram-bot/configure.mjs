// One-time operator commands. This module has no player messaging actions.
import { readFile, writeFile, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { checkIdentity, telegram } from './api.mjs';
import { config, identity } from './menu.mjs';
const scope = { type: 'all_private_chats' };
const languages = ['', 'uz', 'en'];
const desired = () => ({
  name: identity.name,
  menu_button: config('uz').menu_button,
  translations: languages.map((language_code) => {
    const { commands, description, short_description } = config(language_code || 'uz');
    return { language_code, commands, description, short_description };
  }),
});

export async function profile(call) {
  const name = (await call('getMyName')).name;
  const menu_button = await call('getChatMenuButton');
  const translations = [];
  for (const language_code of languages) {
    const lang = { language_code };
    translations.push({
      ...lang,
      commands: await call('getMyCommands', { scope, ...lang }),
      description: (await call('getMyDescription', lang)).description,
      short_description: (await call('getMyShortDescription', lang)).short_description,
    });
  }
  return { name, menu_button, translations };
}

export async function updateProfile(call, current, target) {
  for (const item of target.translations) {
    const { language_code, commands, description, short_description } = item;
    const prev = current.translations.find((t) => t.language_code === language_code);
    if (!equal(commands, prev.commands)) {
      if (commands.length) await call('setMyCommands', { scope, language_code, commands });
      else await call('deleteMyCommands', { scope, language_code });
    }
    if (prev.description !== description) await call('setMyDescription', { description, language_code });
    if (prev.short_description !== short_description)
      await call('setMyShortDescription', { short_description, language_code });
    console.info('Checked commands and descriptions', language_code || 'default');
  }
  if (!equal(current.menu_button, target.menu_button))
    await call('setChatMenuButton', { menu_button: target.menu_button });
  if (current.name !== target.name) await call('setMyName', { name: target.name });
}

async function configure(mode) {
  const dir = process.env.BOT_STATE || '/state';
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const call = telegram(token);
  const botId = await checkIdentity(call);
  const info = await call('getWebhookInfo');
  if (info.url) throw new Error('Another connection is active');
  const original = join(dir, 'before-' + botId);
  const backup = join(original, 'profile.json');
  const oldAvatar = join(original, 'avatar.jpg');
  const photo = async () =>
    (await call('getUserProfilePhotos', { user_id: botId, limit: 1 })).photos[0]?.at(-1);
  if (mode === 'snapshot') {
    const previous = await profile(call);
    const pic = await photo();
    const temp = await mkdtemp(join(dir, 'snapshot-'));
    try {
      if (pic) {
        const file = await call('getFile', { file_id: pic.file_id });
        const res = await fetch('https://api.telegram.org/file/bot' + token + '/' + file.file_path, {
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error('Cannot back up avatar');
        const data = Buffer.from(await res.arrayBuffer());
        if (data.length < 100 || data[0] !== 255 || data[1] !== 216)
          throw new Error('Unexpected avatar format');
        await writeFile(join(temp, 'avatar.jpg'), data, { mode: 0o600, flag: 'wx' });
      }
      await writeFile(
        join(temp, 'profile.json'),
        JSON.stringify({ botId, previous, avatar: pic?.file_unique_id || null }),
        {
          flag: 'wx',
          mode: 0o600,
        },
      );
      // rename refuses to replace a nonempty snapshot, even across concurrent invocations.
      await rename(temp, original);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
    console.log('Original settings saved. Previous photo:', !!pic);
    return;
  }
  const snapshot = JSON.parse(await readFile(backup, 'utf8'));
  if (snapshot.botId !== botId) throw new Error('Wrong account');
  const before = (await photo())?.file_unique_id;
  if (mode === 'apply' || mode === 'restore') {
    await updateProfile(call, await profile(call), mode === 'apply' ? desired() : snapshot.previous);
    const changed = before !== (snapshot.avatar || undefined);
    if (mode === 'apply' ? !changed : changed) {
      if (mode === 'restore' && !snapshot.avatar) await call('removeMyProfilePhoto');
      else
        await call(
          'setMyProfilePhoto',
          { photo: { type: 'static', photo: 'attach://avatar' } },
          { key: 'avatar', file: mode === 'apply' ? 'avatar.jpg' : pathToFileURL(oldAvatar).href },
        );
    }
  } else if (mode !== 'verify') throw new Error('Expected snapshot, apply, restore or verify');
  const current = await profile(call);
  const expected = mode === 'restore' ? snapshot.previous : desired();
  const pic = await photo();
  const verified = {
    identity: (await checkIdentity(call)) === botId,
    name: current.name === expected.name,
    menu: equal(current.menu_button, expected.menu_button),
    languages: current.translations.map((t, i) => equal(t, expected.translations[i])),
    avatar:
      mode === 'restore'
        ? !snapshot.avatar
          ? !pic
          : !!pic && (pic.file_unique_id === snapshot.avatar || pic.file_unique_id !== before)
        : !!pic && pic.file_unique_id !== snapshot.avatar,
    webhookDisabled: !info.url,
  };
  console.info(JSON.stringify(verified));
  if (!Object.values(verified).flat().every(Boolean)) throw new Error('Profile verification failed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  configure(process.argv[2]).catch((e) => {
    console.error(
      'Configuration failed',
      e.name === 'TypeError'
        ? 'network or invalid input'
        : e.code !== undefined
          ? String(e.message).split(':')[0]
          : 'verification',
      e.code || 0,
      e.retryAfter || 0,
    );
    process.exitCode = 1;
  });
}
