import { createRoot } from 'react-dom/client';
import { useEffect } from 'react';
import '../src/lib/i18n';
import { useSettingsStore } from '../src/stores/settingsStore';
import { useGameStore } from '../src/stores/gameStore';
import { soundManager } from '../src/lib/audio/SoundManager';
import { musicManager } from '../src/lib/audio/MusicManager';
import { SOUND_CATALOGUE, MUSIC_SOURCES, type SoundEffect, type MusicContext } from '../src/lib/audio/soundCatalogue';
import { useAppAudio } from '../src/lib/audio/useAppAudio';
import { gameSounds } from '../src/lib/audio/useSoundEffects';
import { Howler } from 'howler';

useSettingsStore.persist.setOptions({ name: 'audio-preview-settings' });
useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, soundEffectsEnabled: !new URLSearchParams(location.search).has('muted'), soundEffectsVolume: 60, musicEnabled: false, musicVolume: 15, hapticsEnabled: false } });
useGameStore.setState({ phase: 'idle' });
const settings = (values: Partial<ReturnType<typeof useSettingsStore.getState>['settings']>) => useSettingsStore.setState(state => ({ settings: { ...state.settings, ...values } }));
Object.assign(window, { audioFixture: { soundManager, musicManager, gameSounds, catalogue: SOUND_CATALOGUE, settings, game: useGameStore, howler: Howler } });
const title = (value: string) => value.replace(/([A-Z])/g, ' $1').replace(/^./, x => x.toUpperCase());
function startMusic(context: MusicContext) {
  useGameStore.setState(context === 'searching'
    ? { phase: 'searching', matchMode: 'ranked', matchmakingRequested: true, connectionState: 'connected', matchJoinInProgress: false }
    : { phase: 'question', matchMode: context, matchmakingRequested: false });
  settings({ musicEnabled: true });
  musicManager.unlock();
}
export function Fixture() {
  useAppAudio();
  const values = useSettingsStore(state => state.settings);
  // This preview exposes every cue immediately, so explicitly warm them all.
  useEffect(() => {
    if (values.soundEffectsEnabled && !new URLSearchParams(location.search).has('appLifecycle')) void soundManager.init();
  }, [values.soundEffectsEnabled]);
  return <main>
    <h1>Your sound preview</h1><p>Local preview using the app’s audio system. Tap any cue to listen. <a href="./match-effects-preview.html">Open the match preview</a> to hear sounds with gameplay.</p>
    <section data-sound="off">
      <label><input aria-label="Sound effects" type="checkbox" checked={values.soundEffectsEnabled} onChange={e => settings({ soundEffectsEnabled: e.target.checked })} />Sound effects</label>
      <label>Effects volume <input aria-label="Effects volume" type="range" min="0" max="100" value={values.soundEffectsVolume} onChange={e => settings({ soundEffectsVolume: +e.target.value })} /></label>
      <h2>Gameplay and interface cues</h2><div className="cues">{(Object.keys(SOUND_CATALOGUE) as SoundEffect[]).map(effect => <button key={effect} data-effect={effect} onClick={() => soundManager.play(effect)}>{title(effect)}</button>)}</div>
      <h2>Search and match music</h2><p>Only the current track is streamed. Search pulses stop when an opponent is found, you cancel, or the app is hidden.</p>
      <div className="cues">{(Object.keys(MUSIC_SOURCES) as MusicContext[]).map(context => <button key={context} data-music={context} onClick={() => startMusic(context)}>{title(context)} music</button>)}<button onClick={() => { useGameStore.setState({ phase: 'idle', matchmakingRequested: false }); settings({ musicEnabled: false }); soundManager.stopAll(); }}>Stop audio</button></div>
      <label>Music volume <input aria-label="Music volume" type="range" min="0" max="100" value={values.musicVolume} onChange={e => settings({ musicVolume: +e.target.value })} /></label>
    </section>
    <h2>Interface feedback</h2><div className="cues"><button>Regular button</button><button data-sound="navigate">Navigation button</button><button data-sound="topicSelect">Choose topic</button><button data-sound="dismiss" onClick={async () => {
      if (useGameStore.getState().phase !== 'searching') return;
      useGameStore.setState({ matchmakingRequested: false });
      await new Promise(resolve => setTimeout(resolve, 40));
      useGameStore.setState({ phase: 'idle' });
    }}>Cancel search</button><button disabled>Disabled button</button></div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
