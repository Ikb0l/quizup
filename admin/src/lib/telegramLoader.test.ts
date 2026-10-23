import { afterEach, expect, it, vi } from 'vitest';
import { loadTelegramMiniAppScript } from './telegramLoader';

afterEach(() => {
  vi.useRealTimers();
  history.replaceState({}, '', '/');
  sessionStorage.clear();
  document.querySelectorAll('script[src*="telegram.org"]').forEach(script => script.remove());
});

it('starts web sign-in without requesting Telegram', async () => {
  await loadTelegramMiniAppScript();
  expect(document.querySelector('script[src*="telegram.org"]')).toBeNull();
});

it('loads Mini App SDK asynchronously and releases sign-in after a blocked CDN', async () => {
  vi.useFakeTimers();
  history.replaceState({}, '', '/#tgWebAppData=signed');
  const loading = loadTelegramMiniAppScript();
  const script = document.querySelector<HTMLScriptElement>('script[src*="telegram.org"]');
  expect(script?.async).toBe(true);
  expect(loadTelegramMiniAppScript()).toBe(loading);
  await vi.advanceTimersByTimeAsync(5000);
  await loading;
  expect(document.querySelector('script[src*="telegram.org"]')).toBeNull();
  const retry = loadTelegramMiniAppScript();
  expect(document.querySelector('script[src*="telegram.org"]')).not.toBeNull();
  document.querySelector('script[src*="telegram.org"]')?.dispatchEvent(new Event('error'));
  await retry;
});
