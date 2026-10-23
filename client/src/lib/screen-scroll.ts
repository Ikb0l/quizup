/** Coalesce history writes without losing the last position on navigation. */
type ScrollEntry = { remember: () => void; flush: () => void };
const managers = new WeakMap<Window, ReturnType<typeof createManager>>();
let entrySerial = 0;
const entryKey = '__quizupScrollEntry';
const pathOf = (win: Window) => win.location.hash.split('?')[0];

function createManager(win: Window) {
  const entries = new Set<ScrollEntry>();
  // Browser-native Back happens before popstate. Keep its last unsaved position
  // in memory until the entry mounts again; pagehide handles document exits.
  const positions = new Map<string, number>();
  let uninstall: (() => void) | undefined;
  let replace: History['replaceState'] = win.history.replaceState;
  const flush = () => { for (const entry of entries) { entry.remember(); entry.flush(); } };
  const install = () => {
    const history = win.history;
    const original = { pushState: history.pushState, replaceState: history.replaceState,
      back: history.back, forward: history.forward, go: history.go };
    replace = original.replaceState;
    const pushState: History['pushState'] = function (this: History, data, unused, url) {
      const previous = history.state;
      flush();
      if (data && typeof data === 'object' && typeof data[entryKey] === 'string' && data[entryKey] === previous?.[entryKey]
        && data.screenScroll === previous?.screenScroll && history.state?.screenScroll) {
        data = { ...data, screenScroll: history.state.screenScroll };
      }
      // A new entry must not reuse an identity copied from history.state.
      if (data && typeof data === 'object' && entryKey in data) { data = { ...data }; delete data[entryKey]; }
      return original.pushState.call(this, data, unused, url);
    };
    const replaceState: History['replaceState'] = function (this: History, data, unused, url) {
      const previous = history.state;
      flush();
      // Callers often spread the previous state before flushing runs. Retain
      // the freshly saved positions instead of replacing them with that copy.
      if (data && typeof data === 'object' && typeof data[entryKey] === 'string' && data[entryKey] === previous?.[entryKey]
        && data.screenScroll === previous?.screenScroll && history.state?.screenScroll) {
        data = { ...data, screenScroll: history.state.screenScroll };
      }
      return original.replaceState.call(this, data, unused, url);
    };
    const back: History['back'] = function (this: History) { flush(); return original.back.call(this); };
    const forward: History['forward'] = function (this: History) { flush(); return original.forward.call(this); };
    const go: History['go'] = function (this: History, delta) { flush(); return original.go.call(this, delta); };
    const wrappers = { pushState, replaceState, back, forward, go };
    Object.assign(history, wrappers);
    const visibility = () => { if (win.document.hidden) flush(); };
    win.addEventListener('pagehide', flush);
    win.document.addEventListener('visibilitychange', visibility);
    return () => {
      // Do not overwrite another consumer's wrapper installed after ours.
      for (const method of Object.keys(wrappers) as (keyof typeof wrappers)[]) {
        if (history[method] === wrappers[method]) Object.assign(history, { [method]: original[method] });
      }
      win.removeEventListener('pagehide', flush);
      win.document.removeEventListener('visibilitychange', visibility);
    };
  };
  return (element: HTMLElement, key: string) => {
    if (!entries.size) uninstall = install();
    const path = pathOf(win);
    let id = win.history.state?.[entryKey];
    if (typeof id !== 'string') {
      id = Date.now().toString(36) + '-' + (++entrySerial).toString(36);
      replace.call(win.history, { ...win.history.state, [entryKey]: id }, '');
    }
    const cacheKey = id + '\0' + path + '\0' + key;
    const saved = positions.get(cacheKey) ?? win.history.state?.screenScroll?.[key];
    const targetTop = typeof saved === 'number' && Number.isFinite(saved) ? saved : 0;
    element.scrollTop = targetTop;
    let restoring = element.scrollTop + 1 < targetTop;
    let stopRestoring = () => { restoring = false; };
    let pending = false;
    let timer: number | undefined, quietTimer: number | undefined;
    const ownsEntry = () => pathOf(win) === path && win.history.state?.[entryKey] === id;
    const persist = () => {
      if (timer !== undefined) { win.clearTimeout(timer); timer = undefined; }
      if (quietTimer !== undefined) { win.clearTimeout(quietTimer); quietTimer = undefined; }
      if (!pending || !ownsEntry()) return;
      pending = false;
      const top = positions.get(cacheKey);
      if (win.history.state?.screenScroll?.[key] === top) return;
      replace.call(win.history, { ...win.history.state,
        screenScroll: { ...win.history.state?.screenScroll, [key]: top } }, '');
    };
    const remember = () => {
      if (!ownsEntry() || restoring) return;
      if (quietTimer !== undefined) { win.clearTimeout(quietTimer); quietTimer = undefined; }
      const top = element.scrollTop;
      positions.delete(cacheKey); positions.set(cacheKey, top);
      while (positions.size > 100) positions.delete(positions.keys().next().value!);
      pending = true;
      if (timer === undefined) timer = win.setTimeout(persist, 200);
    };
    const scrollEnded = () => {
      // Chrome can emit scrollend after every programmatic scrollTop step.
      // Wait for a quiet tail; keep the separate 200 ms timer as the maximum
      // cadence during continuous scrolling. Navigation still flushes now.
      if (!pending) return;
      if (quietTimer !== undefined) win.clearTimeout(quietTimer);
      quietTimer = win.setTimeout(persist, 75);
    };
    const entry = { remember, flush: persist };
    entries.add(entry);
    element.addEventListener('scroll', remember, { passive: true });
    element.addEventListener('scrollend', scrollEnded);
    if (restoring) {
      // A ready page can still receive its list/image content asynchronously.
      // Retain the intended position until it fits, rather than saving a clamp
      // to zero. Stop observing as soon as restored or the user starts scrolling.
      const browser = win as Window & { ResizeObserver?: typeof ResizeObserver; MutationObserver?: typeof MutationObserver };
      let resize: ResizeObserver | undefined;
      let mutation: MutationObserver | undefined;
      const restore = () => {
        if (!restoring) return;
        if (!ownsEntry()) { stopRestoring(); return; }
        element.scrollTop = targetTop;
        if (element.scrollTop + 1 >= targetTop) stopRestoring();
      };
      const userScroll = () => { stopRestoring(); remember(); };
      const pointer = (event: PointerEvent) => { if (event.target === element) userScroll(); };
      const keyboard = (event: KeyboardEvent) => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
          && !((event.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]'))) userScroll();
      };
      stopRestoring = () => {
        restoring = false; resize?.disconnect(); mutation?.disconnect();
        element.removeEventListener('wheel', userScroll); element.removeEventListener('touchmove', userScroll);
        element.removeEventListener('pointerdown', pointer); element.removeEventListener('keydown', keyboard);
      };
      if (browser.ResizeObserver) {
        resize = new browser.ResizeObserver(restore);
        resize.observe(element);
        for (const child of element.children) resize.observe(child);
      }
      if (browser.MutationObserver) {
        mutation = new browser.MutationObserver(() => { for (const child of element.children) resize?.observe(child); restore(); });
        mutation.observe(element, { childList: true, subtree: true });
      }
      if (!resize && !mutation) stopRestoring();
      else {
        element.addEventListener('wheel', userScroll, { passive: true }); element.addEventListener('touchmove', userScroll, { passive: true });
        element.addEventListener('pointerdown', pointer); element.addEventListener('keydown', keyboard);
      }
    }
    // Persist a native Back restoration immediately, including before reload.
    if (positions.has(cacheKey) && win.history.state?.screenScroll?.[key] !== saved) { pending = true; persist(); }
    return () => {
      persist(); stopRestoring();
      entries.delete(entry);
      element.removeEventListener('scroll', remember);
      element.removeEventListener('scrollend', scrollEnded);
      if (!entries.size) { uninstall?.(); uninstall = undefined; }
    };
  };
}

export function trackScreenScroll(element: HTMLElement, key: string, win: Window = window) {
  let track = managers.get(win);
  if (!track) { track = createManager(win); managers.set(win, track); }
  return track(element, key);
}
