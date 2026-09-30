// pagehide can precede visibilitychange. Keep this state outside React so a
// late socket event, settings update or effect remount cannot restart audio.
let suspended = false;
const hide = () => { suspended = true; };
const show = () => { suspended = false; };

export const isAudioPageActive = () => !suspended && typeof document !== 'undefined' && !document.hidden;

// Registered before the managers and hooks, so every pageshow listener sees
// the resumed state, including when the browser restores a cached page.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  if (import.meta.hot) import.meta.hot.dispose(() => {
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  });
}
