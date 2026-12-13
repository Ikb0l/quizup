import { config, defaults, message, t, categories, identity } from './menu.mjs';

const commands = new Set(config('en').commands.map((c) => c.command));
const pages = new Set([...commands, 'language', 'quiet', 'clock']);
const fields = new Set([...Object.keys(categories), 'pushNotifications', 'quietHoursEnabled']);
const html = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function selection(action) {
  if (pages.has(action)) return { view: action };
  if (action === 'alert-settings') return { view: 'notifications', separate: true };
  if (action === 'alert-pause') return { view: 'notifications', change: 'pause', separate: true };
  if (action === 'pause' || action === 'resume') return { view: 'notifications', change: action };
  if (/^lang:(uz|en)$/.test(action)) return { view: 'settings', change: action };
  const toggle = /^set:([a-zA-Z]+):[01]$/.exec(action);
  if (toggle && fields.has(toggle[1]))
    return { view: toggle[1] === 'quietHoursEnabled' ? 'quiet' : 'notifications', change: action };
  if (/^hour:quietHours(Start|End):([0-9]|1[0-9]|2[0-3])$/.test(action))
    return { view: 'quiet', change: action };
  return null;
}

export function keyboardHandler({ call, preferences, botId, now = Date.now, warn = console.warn }) {
  let photoId;
  const upload = { file: 'welcome.jpg', key: 'photo' };
  const cachePhoto = (result) => {
    if (result?.photo?.length) photoId = result.photo.at(-1).file_id;
  };
  async function deliver(chatId, model, edit) {
    const body = '<b>' + html(model.title) + '</b>\n' + html(model.body);
    const base = { chat_id: chatId, parse_mode: 'HTML', reply_markup: model.reply_markup };
    if (edit) {
      const target = { ...base, message_id: edit.message_id };
      if (edit.photo) return call('editMessageCaption', { ...target, caption: body });
      if (!model.photo) return call('editMessageText', { ...target, text: body });
      if (photoId) {
        cachePhoto(
          await call('editMessageMedia', {
            chat_id: chatId,
            message_id: edit.message_id,
            media: { type: 'photo', media: photoId, caption: body, parse_mode: 'HTML' },
            reply_markup: model.reply_markup,
          }),
        );
        return;
      }
      // A worker restart clears the file cache. A menu is also usable without the photo.
      return call('editMessageText', { ...target, text: body });
    }
    if (!model.photo) return call('sendMessage', { ...base, text: body });
    try {
      cachePhoto(
        await call(
          'sendPhoto',
          { ...base, caption: body, ...(photoId ? { photo: photoId } : {}) },
          photoId ? undefined : upload,
        ),
      );
    } catch (e) {
      // A definite media rejection can safely fall back to the same menu as text.
      if (e.code !== 400) throw e;
      photoId = undefined;
      return call('sendMessage', { ...base, text: body });
    }
  }
  return async function onUpdate(update) {
    const cb = update.callback_query;
    const incoming = cb ? cb.message : update.message;
    const sender = cb ? cb.from : incoming?.from;
    const chatId = incoming?.chat?.id;
    const acknowledge = (text) =>
      call('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text } : {}) }).catch(() =>
        warn('Could not acknowledge callback'),
      );
    if (
      !Number.isSafeInteger(chatId) ||
      chatId <= 0 ||
      incoming.chat.type !== 'private' ||
      sender?.id !== chatId ||
      sender.is_bot ||
      incoming.business_connection_id ||
      (cb && (incoming.from?.id !== botId || !incoming.date))
    ) {
      if (cb) await acknowledge();
      return;
    }
    const language = String(sender.language_code || '')
      .toLowerCase()
      .startsWith('en')
      ? 'en'
      : 'uz';
    let target;
    if (cb) {
      const action = typeof cb.data === 'string' && cb.data.startsWith('bk:') ? cb.data.slice(3) : '';
      target = selection(action);
      if (!target) {
        await acknowledge(
          t(language, 'Menyuni ochish uchun /start ni bosing.', 'Use /start to open the menu.'),
        );
        return;
      }
      if (target.view === 'clock') {
        await acknowledge(
          t(language, 'Vaqtni − va + bilan o‘zgartiring.', 'Use − and + to change the hour.'),
        );
        return;
      }
    } else {
      const match = /^\/([a-z_]+)(?:@([a-zA-Z0-9_]+))?(?:\s|$)/i.exec(incoming.text || '');
      if (!match || (match[2] && match[2].toLowerCase() !== identity.username)) return;
      const cmd = match[1].toLowerCase();
      target = { view: commands.has(cmd) ? cmd : 'help' };
    }
    let prefs;
    try {
      prefs = { ...defaults, ...(await preferences(chatId, language, target.change || 'read')) };
    } catch {
      // Keep launch commands usable during a transient settings outage.
      if (target.change || ['settings', 'notifications', 'quiet', 'language'].includes(target.view)) {
        const retry = t(
          language,
          'Sozlamalar ochilmadi. Qayta urinib ko‘ring.',
          'Settings unavailable. Please try again.',
        );
        if (cb) await acknowledge(retry);
        else await call('sendMessage', { chat_id: chatId, text: retry });
        return;
      }
      prefs = { ...defaults, lang: language };
      warn('Opening menu without preferences');
    }
    const s = (u, e) => t(prefs.lang, u, e);
    if (cb) {
      const notice = prefs.conflict
        ? s('Turli vaqtlarni tanlang.', 'Choose different times.')
        : !prefs.linked && target.change && !target.change.startsWith('lang:')
          ? s('Avval ilovani oching.', 'Open the app first.')
          : target.change === 'pause'
            ? s('Telegram xabarlari 1 soatga to‘xtatildi', 'Telegram alerts paused for one hour')
            : target.change
              ? s('Saqlandi', 'Saved')
              : undefined;
      await acknowledge(notice);
    }
    const model = message(target.view, prefs, now(), sender.first_name || '');
    try {
      await deliver(chatId, model, cb && !target.separate ? incoming : null);
    } catch (e) {
      if (!e.unchanged) throw e;
    }
    if (target.view === 'start' || target.change?.startsWith('lang:')) {
      try {
        await call('setChatMenuButton', { chat_id: chatId, menu_button: config(prefs.lang).menu_button });
      } catch {
        warn('Per-chat launch button unavailable');
      }
    }
  };
}
