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

/** Animate a visual copy, leaving the actual destination layout unchanged. */
function flyAvatar(layer: HTMLElement, target: HTMLElement, from: Box, duration: number, opponent = false) {
  const destination = box(target);
  if (!destination) return () => {};
  const copy = target.cloneNode(true) as HTMLElement;
  const style = getComputedStyle(target);
  copy.classList.add('match-handoff__avatar');
  if (opponent) copy.classList.add('match-handoff__avatar--opponent');
  Object.assign(copy.style, {
    position: 'fixed', left: `${destination.left}px`, top: `${destination.top}px`,
    width: `${destination.width}px`, height: `${destination.height}px`, margin: '0',
    fontSize: style.fontSize, color: style.color, background: style.background,
    border: style.border, borderRadius: style.borderRadius, outline: 'none',
    transformOrigin: '0 0', visibility: 'visible',
  });
  layer.append(copy);
  const previousVisibility = target.style.visibility;
  target.style.visibility = 'hidden';
  const animation = copy.animate([
    { transform: `translate(${from.left - destination.left}px, ${from.top - destination.top}px) scale(${from.width / destination.width}, ${from.height / destination.height})`, opacity: opponent ? .35 : 1 },
    { transform: 'translate(0, 0) scale(1)', opacity: 1 },
  ], { duration, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'both' });
  const finish = () => { target.style.visibility = previousVisibility; copy.remove(); };
  animation.onfinish = finish;
  return () => { animation.cancel(); finish(); };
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
    const origin = { left: innerWidth / 2 - 32, top: innerHeight * .35 - 32, width: 64, height: 64 };
    const announcement = document.createElement('span');
    announcement.className = 'match-handoff__label';
    announcement.textContent = label;
    announcement.style.top = `${origin.top + 80}px`;
    layer.append(announcement);
    animations.push(announcement.animate([{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 0 }], { duration: 700, fill: 'both' }));
    const flights = [flyAvatar(layer, own, scene.own, 620), flyAvatar(layer, opponent, origin, 760, true)];
    const cancel = () => { animations.forEach(animation => animation.cancel()); flights.forEach(finish => finish()); layer.remove(); };
    const removeListeners = cancelOnEnvironmentChange(cancel);
    const timer = window.setTimeout(cancel, 900);
    return () => { clearTimeout(timer); removeListeners(); cancel(); };
  }, [ready, enabled, matchId, label, root]);

  useLayoutEffect(() => () => {
    introScene = undefined;
    const state = store.getState();
    if (!root.current || !state.matchId || state.isSpectator || !motionAllowed()
      || (!state.savedChallenge && !['round_intro', 'question'].includes(state.phase))) return;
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
    if (!userId || !scene || scene.matchId !== state.matchId || performance.now() - scene.at > 1500) return;
    const from = scene.players.get(userId);
    scene.players.delete(userId);
    const target = root.current?.querySelector<HTMLElement>('.duel-avatar');
    if (!from || !target || !enabled || !motionAllowed()) return;
    const layer = presentationLayer('gameplay');
    const finish = flyAvatar(layer, target, from, 420);
    const cancel = () => { finish(); layer.remove(); };
    const removeListeners = cancelOnEnvironmentChange(cancel);
    const timer = window.setTimeout(cancel, 460);
    return () => { clearTimeout(timer); removeListeners(); cancel(); };
  }, [root, userId, enabled, store]);
}
