/** One foreground request at a time. Focus/online bursts share a one-second
 * cooldown; hidden pages have no polling timer or new background requests. */
export function startAnnouncementRefresh(refresh: () => Promise<void>, interval = 30000) {
  let stopped = false, pending = false, lastStarted = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!stopped && !document.hidden) timer = setTimeout(run, delay);
  };
  const run = async () => {
    if (stopped || pending || document.hidden) return;
    const remaining = 1000 - (Date.now() - lastStarted);
    if (remaining > 0) { schedule(remaining); return; }
    pending = true; lastStarted = Date.now();
    try { await refresh(); } finally { pending = false; schedule(interval); }
  };
  const wake = () => { clearTimeout(timer); if (!document.hidden) void run(); };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
  void run();
  return { refresh: wake, stop: () => {
    stopped = true; clearTimeout(timer);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('focus', wake);
    window.removeEventListener('online', wake);
  } };
}
