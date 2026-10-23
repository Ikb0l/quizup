import { useCallback, useSyncExternalStore } from 'react';

/** Watch a wall-clock deadline without polling the surrounding screen. */
export function useDeadlinePassed(deadlineMs: number | null): boolean {
  const snapshot = useCallback(() => deadlineMs == null || !Number.isFinite(deadlineMs) || Date.now() >= deadlineMs, [deadlineMs]);
  const subscribe = useCallback((listener: () => void) => {
    if (deadlineMs == null || !Number.isFinite(deadlineMs)) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer !== undefined) clearTimeout(timer);
      listener();
      const remaining = deadlineMs - Date.now();
      // Recheck after a clock correction or a suspended page; long deadlines
      // must not overflow the browser's signed 32-bit timeout limit.
      if (remaining > 0) timer = setTimeout(refresh, Math.min(remaining, 2_147_483_647));
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [deadlineMs]);
  return useSyncExternalStore(subscribe, snapshot, () => true);
}
