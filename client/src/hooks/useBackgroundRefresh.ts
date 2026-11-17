import { useEffect, useRef } from 'react';

interface BackgroundRefreshOptions {
  intervalMs: number;
  immediate?: boolean;
  enabled?: boolean;
  jitterRatio?: number;
}

export function jitteredRefreshDelay(intervalMs: number, jitterRatio: number, random = Math.random): number {
  const safeInterval = Math.max(1_000, Math.floor(intervalMs));
  const safeRatio = Math.max(0, Math.min(0.25, jitterRatio));
  const factor = 1 + (random() * 2 - 1) * safeRatio;
  return Math.max(250, Math.round(safeInterval * factor));
}

/**
 * Runs foreground-only background work without overlap and spreads clients
 * away from a shared wall-clock polling boundary.
 */
export function useBackgroundRefresh(
  task: () => void | Promise<void>,
  { intervalMs, immediate = false, enabled = true, jitterRatio = 0.12 }: BackgroundRefreshOptions
): void {
  const taskRef = useRef(task);
  useEffect(() => { taskRef.current = task; }, [task]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') return;
    let disposed = false;
    let running = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wakeTimer: ReturnType<typeof setTimeout> | null = null;
    const isOnline = () => navigator.onLine !== false;

    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const run = async () => {
      clearTimer();
      if (disposed || document.hidden || !isOnline()) return;
      if (running) {
        queued = true;
        return;
      }
      running = true;
      try {
        await taskRef.current();
      } catch (error) {
        console.warn('Background refresh failed:', error);
      } finally {
        running = false;
        if (!disposed) {
          if (queued) {
            queued = false;
            void run();
          } else if (!document.hidden && isOnline()) {
            timer = setTimeout(() => void run(), jitteredRefreshDelay(intervalMs, jitterRatio));
          }
        }
      }
    };

    const wake = () => {
      if (wakeTimer) clearTimeout(wakeTimer);
      wakeTimer = setTimeout(() => { wakeTimer = null; void run(); }, 100);
    };

    const visibility = () => {
      if (document.hidden) {
        clearTimer();
      } else {
        wake();
      }
    };

    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);

    if (immediate) void run();
    else timer = setTimeout(() => void run(), jitteredRefreshDelay(intervalMs, jitterRatio));

    return () => {
      disposed = true;
      clearTimer();
      if (wakeTimer) clearTimeout(wakeTimer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
    };
  }, [enabled, immediate, intervalMs, jitterRatio]);
}
