import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { checkIdentity, preferences, telegram } from './api.mjs';
import { keyboardHandler } from './handler.mjs';

async function optional(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}
async function save(path, value) {
  await writeFile(path + '.tmp', JSON.stringify(value), { mode: 0o600, flush: true });
  await rename(path + '.tmp', path);
}

export async function consume({
  call,
  settings,
  dir,
  stopped = () => false,
  warn = console.warn,
  now = Date.now,
}) {
  if (await optional(join(dir, 'conflict'))) return 'conflict';
  const botId = await checkIdentity(call);
  const stateFile = join(dir, botId + '.json');
  const heartbeat = join(dir, 'heartbeat');
  const state = JSON.parse((await optional(stateFile)) || 'null') || { activated: Math.floor(now() / 1000) };
  const conflict = async () => {
    await save(join(dir, 'conflict'), true);
    return 'conflict';
  };
  if ((await call('getWebhookInfo')).url) return conflict();
  // Prove connectivity to the private service before accepting any commands.
  await settings(botId, 'uz', 'read');
  await save(stateFile, state);
  const handle = keyboardHandler({ call, preferences: settings, botId, now, warn });
  let wait = 1000;
  let first = true;
  while (!stopped()) {
    // After a week without updates, Telegram may choose a new random update ID.
    if (state.lastUpdate && now() - state.lastUpdate > 6 * 86400000) delete state.offset;
    let updates;
    try {
      updates = await call('getUpdates', {
        ...(state.offset ? { offset: state.offset } : {}),
        allowed_updates: ['message', 'callback_query'],
        limit: 12,
        timeout: first ? 2 : 25,
      });
    } catch (e) {
      if (e.code === 409) return conflict();
      if (e.code === 401) throw e;
      warn('Polling unavailable', e.code || 0);
      await sleep(Math.max(wait, (e.retryAfter || 0) * 1000));
      wait = Math.min(30000, wait * 2);
      continue;
    }
    wait = 1000;
    if (first) {
      console.info('Private command polling ready');
      first = false;
    }
    await save(heartbeat, now());
    for (const update of updates) {
      if (stopped()) break;
      if (!Number.isSafeInteger(update.update_id)) throw new Error('Invalid update');
      if (update.update_id < state.offset) continue;
      // Checkpoint before the first external side effect. A timeout or restart
      // cannot safely replay an unconfirmed sendPhoto or sendMessage.
      state.offset = update.update_id + 1;
      state.lastUpdate = now();
      await save(stateFile, state);
      if (update.message && update.message.date < state.activated) continue;
      try {
        await handle(update);
      } catch (e) {
        warn('Reply failed', e.code || 0);
      }
      await save(heartbeat, now());
    }
  }
}

async function main() {
  const dir = process.env.BOT_STATE || '/state';
  if (process.argv[2] === 'health') {
    const s = await stat(join(dir, 'heartbeat'));
    if (Date.now() - s.mtimeMs > 90000 || (await optional(join(dir, 'conflict')))) process.exitCode = 1;
    return;
  }
  let stopping = false;
  process.on('SIGTERM', () => {
    stopping = true;
  });
  process.on('SIGINT', () => {
    stopping = true;
  });
  const api = telegram(process.env.TELEGRAM_BOT_TOKEN);
  async function call(...args) {
    try {
      return await api(...args);
    } catch (e) {
      // Retry only an explicit rejection, never an ambiguous transport failure.
      if (e.code !== 429 || !e.retryAfter || e.retryAfter > 15 || stopping) throw e;
      await sleep(e.retryAfter * 1000);
      return api(...args);
    }
  }
  const status = await consume({
    call,
    settings: preferences(process.env.NAKAMA_HTTP_KEY),
    dir,
    stopped: () => stopping,
  });
  if (status === 'conflict') {
    console.error('Another Telegram connection is active. Polling locked.');
    while (!stopping) await sleep(3000);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('Worker unavailable', e.code || 0);
    process.exitCode = 1;
  });
}
