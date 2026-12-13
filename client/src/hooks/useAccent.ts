import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import '../styles/client-accent.css';
import { useMotionEnabled } from './useMotionEnabled';

type Accent = 'gold' | 'mint' | 'bookmark' | 'message';
type Target = Element | null | undefined;
const tones = { gold: '#e89a20', mint: '#18b78b', bookmark: '#d0463c', message: '#508bd4' };

function visible(node: Target) {
  if (!node?.isConnected || !node.animate || document.hidden) return;
  const box = node.getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  if (!box.width || !box.height || x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) return;
  const top = document.elementFromPoint(x, y);
  if (top && !node.contains(top) && !top.contains(node)) return;
  return { x, y };
}

/** Only call for a real transition. No timers, cloned content, or moving hit targets. */
export function useAccent() {
  const enabled = useMotionEnabled();
  const live = useRef(false);
  const playing = useRef(new Set<Animation>());
  useLayoutEffect(() => {
    const group = playing.current;
    live.current = enabled;
    return () => {
      live.current = false;
      group.forEach(animation => animation.cancel());
      group.clear();
    };
  }, [enabled]);

  return useCallback((target: Target, tone: Accent = 'mint', source?: Target) => {
    if (!live.current || !target) return;
    const end = visible(target);
    if (!end) return;
    const group = playing.current;
    const play = (animation: Animation, cleanup?: () => void) => {
      group.add(animation);
      const done = () => { group.delete(animation); cleanup?.(); };
      void animation.finished.then(done, done);
    };
    if (tone === 'message') {
      play(target.animate([{ opacity: .55, translate: '0 5px' }, { opacity: 1, translate: '0 0' }],
        { duration: 180, easing: 'ease-out' }));
      return;
    }
    const color = tones[tone];
    const start = visible(source);
    const delay = start ? 370 : 0;
    if (start) {
      const token = document.createElement('span');
      token.setAttribute('aria-hidden', 'true');
      token.className = 'client-spark client-spark--' + tone;
      token.style.color = color;
      document.body.append(token);
      const position = (x: number, y: number) => 'translate(' + x + 'px,' + y + 'px)';
      const travel = token.animate([
        { transform: position(start.x, start.y) + ' scale(.7)', opacity: 0 },
        { opacity: 1, offset: .12 },
        { transform: position((start.x + end.x) / 2 + Math.min(24, (innerWidth - end.x) / 4), Math.max(12, (start.y + end.y) / 2 - 22)) + ' rotate(-12deg)' },
        { transform: position(end.x, end.y) + ' scale(.68)', opacity: 0 },
      ], { duration: 440, easing: 'cubic-bezier(.3,0,.4,1)' });
      const stop = () => travel.cancel();
      window.addEventListener('scroll', stop, true);
      window.addEventListener('resize', stop);
      play(travel, () => {
        token.remove();
        window.removeEventListener('scroll', stop, true);
        window.removeEventListener('resize', stop);
      });
    }
    play(target.animate([
      { boxShadow: '0 0 0 0 ' + color + '00' },
      { boxShadow: '0 0 0 2px ' + color + 'bb, 0 0 14px ' + color + '55', offset: .24 },
      { boxShadow: '0 0 0 6px ' + color + '00' },
    ], { duration: 490, delay, easing: 'ease-out' }));
  }, []);
}

/** Observe committed values only. Initial load, route changes and remounts stay quiet. */
export function useChange<T>(scope: string, value: T, changed: (previous: T) => void) {
  const previous = useRef({ scope, value });
  useEffect(() => {
    const last = previous.current;
    previous.current = { scope, value };
    if (last.scope === scope && !Object.is(last.value, value)) changed(last.value);
  }, [scope, value, changed]);
}
