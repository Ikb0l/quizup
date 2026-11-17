import { useEffect, useRef, useState } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import type { mountAward } from './awardRenderer';

type Controller = ReturnType<typeof mountAward>;
export function AwardSculpture({ family, tier, compact, moving = true }: { family: string; tier: number; compact: boolean; moving?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null), canvas = useRef<HTMLCanvasElement>(null), controller = useRef<Controller>();
  const [visible, setVisible] = useState(false), [ready, setReady] = useState(false), [failed, setFailed] = useState(false), [settled, setSettled] = useState(false);
  const motion = useMotionEnabled();
  const allowed = motion && moving && visible && !compact && !failed && !settled;
  const current = useRef({ visible, allowed }); current.current = { visible, allowed };
  useEffect(() => {
    if (!visible || !motion || !ref.current?.closest('.award-stage--cinematic')) return;
    const timer = window.setTimeout(() => setSettled(true), 9000);
    return () => window.clearTimeout(timer);
  }, [visible, motion]);
  useEffect(() => {
    const node = ref.current;
    if (!node || compact) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(e => e.isIntersecting)), { threshold: .1 }); observer.observe(node);
    const host = node.closest('button, article, .award-stage') || node;
    const point = (event: Event) => { const e = event as PointerEvent; const bounds = node.getBoundingClientRect(); controller.current?.point(Math.max(-1, Math.min(1, (e.clientX - bounds.left) / bounds.width * 2 - 1)), Math.max(-1, Math.min(1, (e.clientY - bounds.top) / bounds.height * 2 - 1))); };
    const leave = () => controller.current?.point(0, 0);
    host.addEventListener('pointermove', point); host.addEventListener('pointerleave', leave);
    return () => { observer.disconnect(); host.removeEventListener('pointermove', point); host.removeEventListener('pointerleave', leave); };
  }, [compact]);
  useEffect(() => {
    if (!visible || compact || failed || controller.current) return;
    let cancelled = false;
    void import('./awardRenderer').then(({ mountAward: mount }) => {
      if (cancelled || !canvas.current) return;
      controller.current = mount(canvas.current, family, tier, () => { if (!cancelled) setReady(true); }, () => { if (!cancelled) { setReady(false); setFailed(true); } });
      controller.current.configure(current.current.visible, current.current.allowed);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; controller.current?.dispose(); controller.current = undefined; };
  }, [visible, family, tier, compact, failed]);
  useEffect(() => { controller.current?.configure(visible, allowed); }, [visible, allowed]);
  return <span ref={ref} className="award-sculpture" data-renderer={ready && !failed ? 'webgl' : 'poster'} data-motion={ready && allowed ? 'active' : 'still'}>
    <img className="award-sculpture__poster" src={'/assets/achievements/' + family + '-' + tier + '.webp'} alt="" width={512} height={512} decoding="async" loading="lazy" />
    {!compact && <canvas ref={canvas} className="award-sculpture__canvas" aria-hidden="true" />}
  </span>;
}
