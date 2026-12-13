import { readFile } from 'node:fs/promises';
import { identity } from './menu.mjs';

export class BotError extends Error {
  constructor(method, code, details) {
    // Never log error bodies, chat content or a URL with credentials.
    super(`${method}: Telegram error ${code}`);
    this.code = code;
    this.retryAfter = Number(details?.parameters?.retry_after) || 0;
    this.unchanged = code === 400 && /message is not modified/i.test(details?.description || '');
  }
}

export function telegram(token, request = fetch) {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token || '')) throw new Error('Missing bot token');
  return async function call(method, fields = {}, upload) {
    const options = {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(method === 'getUpdates' ? 38000 : 12000),
    };
    if (upload) {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields))
        form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
      const bytes = await readFile(new URL(upload.file, import.meta.url));
      form.append(upload.key, new Blob([bytes], { type: 'image/jpeg' }), upload.file);
      options.body = form;
    } else {
      options.headers = { 'content-type': 'application/json' };
      options.body = JSON.stringify(fields);
    }
    let result;
    try {
      const response = await request('https://api.telegram.org/bot' + token + '/' + method, options);
      result = await response.json();
    } catch {
      throw new BotError(method, 0);
    }
    if (!result.ok) throw new BotError(method, result.error_code || 0, result);
    return result.result;
  };
}

export async function checkIdentity(call) {
  const me = await call('getMe');
  if (me.username?.toLowerCase() !== identity.username || !me.is_bot || !me.has_main_web_app)
    throw new Error('Unexpected Telegram bot or missing Mini App');
  return me.id;
}

export function preferences(key, host = 'http://nakama:7350') {
  if (!key) throw new Error('Missing Nakama service key');
  const base = new URL(host);
  if (!['nakama', '127.0.0.1', 'localhost'].includes(base.hostname))
    throw new Error('Expected local game server');
  const url = new URL('/v2/rpc/_telegram_preferences', base);
  url.searchParams.set('http_key', key);
  return async (chatId, language, action) => {
    try {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(JSON.stringify({ chatId, language, action })),
        signal: AbortSignal.timeout(4500),
      });
      if (!response.ok) throw new Error();
      const result = JSON.parse((await response.json()).payload);
      if (typeof result.linked !== 'boolean' || !['uz', 'en'].includes(result.lang)) throw new Error();
      return result;
    } catch {
      throw new Error('Game settings unavailable');
    }
  };
}
