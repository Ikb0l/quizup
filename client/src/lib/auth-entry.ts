// Only known authentication failures are shown verbatim through localized copy.
// Unexpected server messages may contain implementation details.
export function authErrorKey(message: string, fallback = 'auth.errors.requestFailed'): string {
  const value = message.toLowerCase();
  if (/rate limit exceeded|too many (?:requests|attempts)|\(429\)/.test(value)) return 'feedback.rateLimited';
  if (/service unavailable|bad gateway|gateway timeout|maintenance|\(50[234]\)/.test(value)) return 'feedback.service';
  if (value.includes('invalid nickname or password')) return 'auth.errors.credentials';
  if (value.includes('nickname is already taken')) return 'auth.errors.nicknameTaken';
  if (value.includes('referral code has expired')) return 'auth.errors.referralExpired';
  if (value.includes('maximum uses') || value.includes('no longer active')) return 'auth.errors.referralUnavailable';
  if (value.includes('referral code not found') || value.includes('invalid referral')) return 'auth.errors.referralInvalid';
  if (value.includes('failed to fetch') || value.includes('network') || value.includes('timeout') || value.includes('socket')) return 'auth.errors.connection';
  return fallback;
}

let telegramScriptTask: Promise<void> | null = null;

export function loadTelegramLoginScript(): Promise<void> {
  if (window.Telegram?.Login?.auth) return Promise.resolve();
  if (telegramScriptTask) return telegramScriptTask;

  telegramScriptTask = new Promise<void>((resolve, reject) => {
    // A failed or incomplete previous script must not trap future retries.
    document.querySelector('script[data-telegram-login]')?.remove();
    const script = document.createElement('script');
    const finish = (ready: boolean) => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (ready) resolve();
      else {
        script.remove();
        reject(new Error('Telegram login unavailable'));
      }
    };
    const timeout = setTimeout(() => finish(false), 10000);
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.async = true;
    script.dataset.telegramLogin = 'true';
    script.onload = () => finish(Boolean(window.Telegram?.Login?.auth));
    script.onerror = () => finish(false);
    document.body.appendChild(script);
  }).finally(() => { telegramScriptTask = null; });
  return telegramScriptTask;
}

let miniAppScriptTask: Promise<void> | null = null;

function hasTelegramLaunch(): boolean {
  if (/(?:[?#&])tgWebApp(?:Data|Version|Platform)=/.test(window.location.hash + window.location.search)) return true;
  try {
    // Telegram retains launch parameters here when our hash router changes pages.
    const stored = JSON.parse(sessionStorage.getItem('__telegram__initParams') || 'null');
    return Boolean(stored?.tgWebAppData || stored?.tgWebAppPlatform);
  } catch {
    return false;
  }
}

// Web startup needs no Telegram CDN. Mini Apps render their loading/retry screen
// while the SDK loads, before authentication consumes its signed launch data.
export function loadTelegramMiniAppScript(): Promise<void> {
  if (window.Telegram?.WebApp || !hasTelegramLaunch()) return Promise.resolve();
  if (miniAppScriptTask) return miniAppScriptTask;
  miniAppScriptTask = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const finish = (ready: boolean) => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (ready) {
        window.dispatchEvent(new Event('telegram-sdk-ready'));
        resolve();
      } else {
        script.remove();
        reject(new Error('Telegram network timeout'));
      }
    };
    const timeout = setTimeout(() => finish(false), 12000);
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.async = true;
    script.onload = () => finish(Boolean(window.Telegram?.WebApp));
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  }).finally(() => { miniAppScriptTask = null; });
  return miniAppScriptTask;
}
