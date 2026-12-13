import { useLayoutEffect, type RefObject } from 'react';
import { useMatchSessionStore, useMatchState } from './useMatchSession';
import { useGameStore } from '../stores/gameStore';
import { useSettingsStore } from '../stores/settingsStore';
import '../styles/match-handoff.css';

type Box = { left: number; top: number; width: number; height: number };
type SearchScene = { matchId: string; at: number; own: Box; map: HTMLElement };
type IntroScene = { matchId: string; at: number; players: Map<string, Box> };
let searchScene: SearchScene | undefined;
let introScene: IntroScene | undefined;

const motionAllowed = () => !document.hidden && !useSettingsStore.getState().settings.reducedMotion
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const box = (element: Element | null): Box | undefined => {
  if (!element?.isConnected) return;
  const { left, top, width, height } = element.getBoundingClientRect();
  if (width > 0 && height > 0) return { left, top, width, height };
};

/** Capture only when the authoritative countdown replaces a real search.
 * No phase, timer, audio or network behaviour is controlled by this module. */
export function useSearchHandoff(root: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => () => {
    searchScene = undefined;
    const state = useGameStore.getState();
    const own = box(root.current?.querySelector('.opponent-search__pin .duel-avatar') || null);
    const world = root.current?.querySelector<HTMLElement>('.search-world');
    if (!own || !world || state.phase !== 'countdown' || !state.matchId || state.isSpectator || !motionAllowed()) return;
    const map = world.cloneNode(true) as HTMLElement;
    const selector = '.search-world__track, .search-world__player, .search-world__light-band, .search-world__connection';
    const originals = world.querySelectorAll<HTMLElement | SVGElement>(selector);
    map.querySelectorAll<HTMLElement | SVGElement>(selector).forEach((node, i) => {
      const style = getComputedStyle(originals[i]);
      node.style.animation = 'none';
      node.style.transform = style.transform;
      node.style.opacity = style.opacity;
    });
    searchScene = { matchId: state.matchId, at: performance.now(), own, map };
  }, [root]);
}

function presentationLayer(stage: string) {
  const layer = document.createElement('div');
  layer.className = 'arena match-handoff';
  layer.dataset.stage = stage;
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  return layer;
}

/** Move the complete portrait while keeping its photo aligned with the captured
 * source face. Frame dimensions can differ between search, intro and gameplay. */
function flyPortrait(layer: HTMLElement, target: HTMLElement, from: Box, duration: number, opponent = false) {
  const visual = target.closest<HTMLElement>('.progression-portrait--ornate') || target;
  const destination = box(visual);
  const face = box(target);
  if (!destination || !face) return () => {};
  const copy = visual.cloneNode(true) as HTMLElement;
  const style = getComputedStyle(visual);
  copy.classList.add('match-handoff__portrait');
  if (opponent) copy.classList.add('match-handoff__portrait--opponent');
  Object.assign(copy.style, {
    position: 'fixed', left: `${destination.left}px`, top: `${destination.top}px`,
    width: `${destination.width}px`, height: `${destination.height}px`, margin: '0',
    fontSize: style.fontSize, color: style.color, background: style.background,
    border: style.border, borderRadius: style.borderRadius, outline: 'none',
    transformOrigin: '0 0', visibility: 'visible',
  });
  // The overlay sits outside the match layout. Preserve the photo's appearance
  // (especially fallback initials) without copying layout-dependent dimensions.
  const photo = copy.matches('.duel-avatar') ? copy : copy.querySelector<HTMLElement>('.duel-avatar');
  if (photo) {
    const photoStyle = getComputedStyle(target);
    Object.assign(photo.style, {
      fontFamily: photoStyle.fontFamily, fontSize: photoStyle.fontSize,
      fontWeight: photoStyle.fontWeight, lineHeight: photoStyle.lineHeight,
      color: photoStyle.color, background: photoStyle.background,
      border: photoStyle.border, borderRadius: photoStyle.borderRadius,
    });
    if (photo !== copy) photo.style.boxShadow = photoStyle.boxShadow;
  }
  layer.append(copy);
  const previousVisibility = visual.style.visibility;
  visual.style.visibility = 'hidden';
  const scaleX = from.width / face.width, scaleY = from.height / face.height;
  const x = from.left - destination.left - (face.left - destination.left) * scaleX;
  const y = from.top - destination.top - (face.top - destination.top) * scaleY;
  const animation = copy.animate([
    { transform: `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`, opacity: opponent ? .35 : 1 },
    { transform: 'translate(0, 0) scale(1)', opacity: 1 },
  ], { duration, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'both' });
  const finish = () => { appearanceObserver.disconnect(); visual.style.visibility = previousVisibility; copy.remove(); };
  animation.onfinish = finish;
  const cancel = () => { animation.cancel(); finish(); };
  // A late identity, new photo, or artwork fallback replaces the rendered
  // portrait. Restore that complete version before a stale copy can split it.
  const anchor = target.closest('.duel-portrait, .match-sequence-player__portrait') || visual;
  const appearanceObserver = new MutationObserver(cancel);
  appearanceObserver.observe(anchor, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'src', 'srcset'] });
  return cancel;
}

function cancelOnEnvironmentChange(cancel: () => void) {
  window.addEventListener('resize', cancel);
  document.addEventListener('visibilitychange', cancel);
  return () => {
    window.removeEventListener('resize', cancel);
    document.removeEventListener('visibilitychange', cancel);
  };
}

export function useIntroHandoff(root: RefObject<HTMLElement | null>, ready: boolean, enabled: boolean, label: string) {
  const store = useMatchSessionStore();
  const matchId = useMatchState(state => state.matchId);
  useLayoutEffect(() => {
    const scene = searchScene;
    if (!ready || !root.current || !scene || scene.matchId !== matchId) return;
    searchScene = undefined;
    if (!enabled || !motionAllowed() || performance.now() - scene.at > 1500) return;
    const own = root.current.querySelector<HTMLElement>('.match-sequence-player:not(.match-sequence-player--lower) .duel-avatar');
    const opponent = root.current.querySelector<HTMLElement>('.match-sequence-player--lower .duel-avatar');
    if (!own || !opponent) return;
    const { countdownEndsAtMs, serverTimeOffsetMs } = store.getState();
    const remaining = countdownEndsAtMs == null ? Infinity : countdownEndsAtMs + (serverTimeOffsetMs ?? 0) - Date.now();
    if (remaining < 850) return;
    root.current.setAttribute('data-discovery', 'true');
    const layer = presentationLayer('discovery');
    layer.append(scene.map);
    const track = scene.map.querySelector<HTMLElement>('.search-world__track');
    const animations: Animation[] = [];
    if (track) {
      const start = new DOMMatrix(getComputedStyle(track).transform);
      const end = new DOMMatrix(start.toString());
      end.m41 -= 18;
      animations.push(track.animate([{ transform: start.toString() }, { transform: end.toString() }], { duration: 850, easing: 'ease-out', fill: 'both' }));
    }
    animations.push(scene.map.animate([{ opacity: 1 }, { opacity: .9, offset: .2 }, { opacity: 0 }], { duration: 800, fill: 'both' }));
    // The map has no information about an opponent’s location. Launch a
    // matched pair from opposite sides and converge on the measured VS line.
    const horizon = root.current.querySelector('.match-sequence-divider')!.getBoundingClientRect().top;
    const diameter = Math.min(scene.own.width, 72);
    const origin = { left: -diameter, top: horizon - diameter / 2, width: diameter, height: diameter };
    const announcement = document.createElement('span');
    announcement.className = 'match-handoff__label';
    announcement.textContent = label;
    announcement.style.top = `${horizon - Math.min(140, innerHeight * .2)}px`;
    layer.append(announcement);
    animations.push(announcement.animate([{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 0 }], { duration: 700, fill: 'both' }));
    const flights = [flyPortrait(layer, own, origin, 620), flyPortrait(layer, opponent, { ...origin, left: innerWidth }, 620, true)];
    const cancel = () => { animations.forEach(animation => animation.cancel()); flights.forEach(finish => finish()); layer.remove(); };
    const removeListeners = cancelOnEnvironmentChange(cancel);
    const timer = window.setTimeout(cancel, 900);
    return () => { clearTimeout(timer); removeListeners(); cancel(); };
  }, [ready, enabled, matchId, label, root, store]);

  useLayoutEffect(() => () => {
    introScene = undefined;
    const state = store.getState();
    if (!root.current || !state.matchId || state.isSpectator || !motionAllowed()
      || state.phase !== 'round_intro' || state.roundIntro?.authoritativeSnapshot) return;
    const players = new Map<string, Box>();
    root.current.querySelectorAll<HTMLElement>('[data-intro-player]').forEach(player => {
      const position = box(player.querySelector('.duel-avatar'));
      if (player.dataset.introPlayer && position) players.set(player.dataset.introPlayer, position);
    });
    introScene = { matchId: state.matchId, at: performance.now(), players };
  }, [root, store]);
}

export function useGameplayHandoff(root: RefObject<HTMLElement | null>, userId: string | undefined, enabled: boolean) {
  const store = useMatchSessionStore();
  useLayoutEffect(() => {
    const scene = introScene;
    const state = store.getState();
    if (!userId || !enabled || !scene || scene.matchId !== state.matchId || performance.now() - scene.at > 1500) return;
    const from = scene.players.get(userId);
    scene.players.delete(userId);
    const target = root.current?.querySelector<HTMLElement>('.duel-avatar');
    const round = state.roundIntro;
    if (!from || !target || !motionAllowed() || state.phase !== 'round_intro' || !round || round.authoritativeSnapshot) return;
    const remaining = round.endsAtMs + (state.serverTimeOffsetMs ?? 0) - Date.now();
    const duration = Math.min(420, remaining - 40);
    if (duration < 100) return;
    const layer = presentationLayer('gameplay');
    const finish = flyPortrait(layer, target, from, duration);
    const cancel = () => { finish(); layer.remove(); };
    const removeListeners = cancelOnEnvironmentChange(cancel);
    const timer = window.setTimeout(cancel, duration + 40);
    return () => { clearTimeout(timer); removeListeners(); cancel(); };
  }, [root, userId, enabled, store]);
}
