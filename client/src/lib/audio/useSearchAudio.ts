import { useEffect } from 'react';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { soundManager } from './SoundManager';
import { isAudioPageActive } from './audioLifecycle';

type SearchState = Pick<ReturnType<typeof useGameStore.getState>,
  'phase' | 'matchMode' | 'matchmakingRequested' | 'matchJoinInProgress' | 'connectionState'>;

export const isSearchAudioActive = (state: SearchState) => state.phase === 'searching' &&
  state.matchMode === 'ranked' && state.matchmakingRequested && !state.matchJoinInProgress &&
  state.connectionState === 'connected';

/** A quiet search pulse, independent of decorative map pins and server polling. */
export function useSearchAudio(searching: boolean) {
  const enabled = useSettingsStore(state => state.settings.soundEffectsEnabled && state.settings.soundEffectsVolume > 0);
  useEffect(() => {
    if (!searching || !enabled) return;
    let timer: number | undefined;
    const stop = () => {
      window.clearInterval(timer);
      timer = undefined;
      soundManager.stopGroup('search');
    };
    const pulse = () => {
      // A match can arrive before React runs this effect's cleanup.
      if (isAudioPageActive() && isSearchAudioActive(useGameStore.getState())) soundManager.play('searchPulse');
    };
    const resume = () => {
      stop();
      if (isAudioPageActive()) timer = window.setInterval(pulse, 8000);
    };
    resume();
    pulse();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', resume);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', resume);
    };
  }, [searching, enabled]);
}
