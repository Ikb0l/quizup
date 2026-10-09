import { useEffect } from 'react';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { musicManager } from './MusicManager';
import { soundManager } from './SoundManager';
import { useSoundEffects } from './useSoundEffects';
import type { SoundEffect } from './soundCatalogue';
import { isSearchAudioActive, useSearchAudio } from './useSearchAudio';
import { isAudioPageActive } from './audioLifecycle';

/** App-level lifecycle; no per-frame work or state updates on the input path. */
export function useAppAudio() {
  useSoundEffects();
  const enabled = useSettingsStore(state => state.settings.musicEnabled);
  const volume = useSettingsStore(state => state.settings.musicVolume);
  const searching = useGameStore(isSearchAudioActive);
  const context = useGameStore(state => isSearchAudioActive(state) ? 'searching' : ['countdown', 'round_intro', 'question', 'reveal'].includes(state.phase)
    ? state.matchMode === 'practice' ? 'practice' : state.matchMode === 'tournament' ? 'tournament' : 'ranked'
    : null);
  const phase = useGameStore(state => state.phase);
  const effectsEnabled = useSettingsStore(state => state.settings.soundEffectsEnabled);
  useEffect(() => {
    if (effectsEnabled && !['idle', 'selecting', 'error'].includes(phase)) void soundManager.init(true).catch(() => {});
  }, [phase, effectsEnabled]);
  useEffect(() => {
    musicManager.configure(context, enabled, volume);
  }, [enabled, volume, context]);
  useEffect(() => {
    if (phase !== 'question') soundManager.stopGroup('warning');
    if (['idle', 'selecting', 'searching', 'error'].includes(phase)) soundManager.stopScene();
  }, [phase]);
  useSearchAudio(searching);
  useEffect(() => {
    const unlock = () => musicManager.unlock(useSettingsStore.getState().settings.musicEnabled);
    const visibility = () => { if (!isAudioPageActive()) musicManager.pause(); else musicManager.play(); };
    const hide = () => { musicManager.pause(); soundManager.stopAll(); };
    const candidates = new WeakMap<Event, SoundEffect>();
    const capture = (event: MouseEvent) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>('button, [role="tab"], a[href]');
      // Gameplay has its own confirmed cues; never double up answer clicks.
      if (!target || target.closest('.duel-live, [data-sound="off"]') || target.matches(':disabled, [aria-disabled="true"], [aria-current="page"]')) return;
      const requested = target.dataset.sound;
      candidates.set(event, requested === 'topicSelect' || requested === 'dismiss' ? requested
        : requested === 'navigate' || target.getAttribute('role') === 'tab' ? 'navigate' : 'click');
    };
    const click = (event: MouseEvent) => {
      if (event.isTrusted) unlock();
      // Remember availability before React selects/disables the button, but run
      // optional audio after the action (and any transport) has already started.
      const effect = candidates.get(event);
      if (effect) soundManager.play(effect);
    };
    document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    document.addEventListener('keydown', unlock, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', visibility);
    window.addEventListener('online', visibility);
    document.addEventListener('click', capture, true);
    document.addEventListener('click', click);
    return () => {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', visibility);
      window.removeEventListener('online', visibility);
      document.removeEventListener('click', capture, true);
      document.removeEventListener('click', click);
      musicManager.setContext(null);
      soundManager.stopAll();
    };
  }, []);
}
