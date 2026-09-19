import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

const threshold = 64;

/** Only claim a deliberate downward touch at the top of this feed's scroll container. */
export function usePullToRefresh(ref: RefObject<HTMLElement>, onRefresh: () => Promise<unknown>, enabled = true) {
  const callback = useRef(onRefresh);
  useEffect(() => { callback.current = onRefresh; }, [onRefresh]);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!enabled || inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    setDistance(0);
    try { await callback.current(); }
    finally { inFlight.current = false; if (mounted.current) setRefreshing(false); }
  }, [enabled]);

  useEffect(() => {
    mounted.current = true;
    const container = ref.current?.closest<HTMLElement>('.content-scrollable');
    if (!container || !enabled) return () => { mounted.current = false; };
    const overscroll = container.style.overscrollBehaviorY;
    container.style.overscrollBehaviorY = 'contain';
    let start: { x: number; y: number } | null = null;
    let pull = 0;
    const cancel = () => { start = null; pull = 0; setDistance(0); };
    const onStart = (event: TouchEvent) => {
      if (inFlight.current || event.touches.length !== 1 || container.scrollTop > 0 || document.querySelector('dialog[open]')) return;
      const target = event.target;
      if (target instanceof Element && target.closest('button,a,input,select,textarea,summary,[role="slider"],.community-gallery')) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      if (event.touches.length !== 1 || container.scrollTop > 0) { cancel(); return; }
      const dx = event.touches[0].clientX - start.x, dy = event.touches[0].clientY - start.y;
      if (dy < -4 || Math.abs(dx) > Math.max(12, dy * .8)) { cancel(); return; }
      if (dy <= 8) return;
      if (!event.cancelable) { cancel(); return; }
      event.preventDefault();
      pull = Math.min(88, (dy - 8) * .45);
      setDistance(pull);
    };
    const onEnd = () => {
      const ready = pull >= threshold;
      cancel();
      if (ready) void refresh();
    };
    container.addEventListener('touchstart', onStart, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd);
    container.addEventListener('touchcancel', cancel);
    return () => {
      mounted.current = false;
      container.style.overscrollBehaviorY = overscroll;
      container.removeEventListener('touchstart', onStart);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
      container.removeEventListener('touchcancel', cancel);
    };
  }, [enabled, ref, refresh]);
  return { distance, refreshing, armed: distance >= threshold, refresh };
}
