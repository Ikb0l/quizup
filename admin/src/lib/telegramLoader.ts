let pending: Promise<void> | null = null;

function hasTelegramLaunch(): boolean {
  if (/(?:[?#&])tgWebApp(?:Data|Version|Platform)=/.test(location.hash + location.search)) return true;
  try {
    const stored = JSON.parse(sessionStorage.getItem('__telegram__initParams') || 'null');
    return Boolean(stored?.tgWebAppData || stored?.tgWebAppPlatform);
  } catch { return false; }
}

// Render the application immediately. Only Mini App launches need this CDN;
// a failed load still allows the administrator to use the token sign-in form.
export function loadTelegramMiniAppScript(): Promise<void> {
  if (window.Telegram?.WebApp || !hasTelegramLaunch()) return Promise.resolve();
  if (pending) return pending;
  pending = new Promise<void>((resolve) => {
    const script = document.createElement('script');
    const finish = () => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (!window.Telegram?.WebApp) script.remove();
      resolve();
    };
    const timeout = setTimeout(finish, 5000);
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.async = true;
    script.onload = finish;
    script.onerror = finish;
    document.head.appendChild(script);
  }).finally(() => { pending = null; });
  return pending;
}
