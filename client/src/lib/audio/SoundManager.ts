import { Howl, Howler } from 'howler';
import { useSettingsStore } from '../../stores/settingsStore';
import { SOUND_CATALOGUE, type SoundEffect } from './soundCatalogue';
import { isAudioPageActive } from './audioLifecycle';
export type { SoundEffect } from './soundCatalogue';

type LoadedSound = { sound: Howl; ready: Promise<void>; settle: () => void; failed: boolean; retryAt: number };
type Group = (typeof SOUND_CATALOGUE)[SoundEffect]['group'];
type RoundTransition = 'roundIntro' | 'questionReveal' | 'matchFound' | 'tournamentIntro';
const ANSWER_QUIET_GAP_MS = 250;
const unit = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value / 100)) : 0;

class SoundManager {
  private sources = new Map<string, LoadedSound>();
  private requested = new Set<SoundEffect>();
  private active = new Map<Group, { effect: SoundEffect; sound: Howl; id: number; gain: number }>();
  private lastPlayed = new Map<Group, { src: string; at: number }>();
  private presented = new Set<string>();
  private answerQuietUntil = -Infinity;
  private unlocking: Promise<void> | null = null;
  private waiting = new Map<Group, { token: symbol; effect: SoundEffect }>();
  private unlocked = false;
  private unlockStartedAt = -Infinity;
  private recoveredAt = -Infinity;
  private generation = 0;
  private unsubscribe: (() => void) | null = null;
  private visibility = () => { if (!isAudioPageActive()) this.stopAll(); else this.recover(); };
  private recover = () => {
    if (!isAudioPageActive() || !useSettingsStore.getState().settings.soundEffectsEnabled || performance.now() - this.recoveredAt < 5000) return;
    this.recoveredAt = performance.now();
    // Recover only cues requested by this visit; resuming Home must not fetch
    // the entire gameplay catalogue.
    void this.preload([...this.requested], true).catch(() => {});
  };

  private connect() {
    if (this.unsubscribe) return;
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.visibility);
    window.addEventListener('pageshow', this.visibility);
    window.addEventListener('online', this.recover);
    this.unsubscribe = useSettingsStore.subscribe(({ settings }, { settings: previous }) => {
      if (!settings.soundEffectsEnabled || settings.soundEffectsVolume <= 0) this.stopAll();
      else if (settings.soundEffectsVolume !== previous.soundEffectsVolume) {
        for (const item of this.active.values()) {
          try { item.sound.volume(unit(settings.soundEffectsVolume) * item.gain, item.id); } catch { /* Optional feedback. */ }
        }
      }
    });
  }

  private load(effect: SoundEffect, retryFailed = false): LoadedSound {
    this.requested.add(effect);
    const { src } = SOUND_CATALOGUE[effect];
    const existing = this.sources.get(src);
    if (existing && (!existing.failed || (!retryFailed && performance.now() < existing.retryAt))) return existing;
    if (existing) {
      existing.settle();
      try { existing.sound.unload(); } catch { /* Still allow a fresh load. */ }
    }
    let settle = () => {};
    const ready = new Promise<void>(resolve => { settle = resolve; });
    const finish = (failed: boolean) => {
      if (this.sources.get(src) !== entry) return;
      entry.failed = failed;
      entry.retryAt = failed ? performance.now() + 5000 : 0;
      entry.settle();
    };
    const sound = new Howl({ src: [src], preload: false, pool: 2, volume: 0,
      onload: () => finish(false), onloaderror: () => finish(true),
      // Never queue a stale event for a later browser unlock.
      onplayerror: id => { try { sound.stop(id); } catch { /* Optional feedback. */ } },
    });
    const entry: LoadedSound = { sound, ready, failed: false, retryAt: 0,
      settle: () => { clearTimeout(timer); settle(); },
    };
    this.sources.set(src, entry);
    // A stalled request must not leave initialization or the preview pending forever.
    const timer = setTimeout(() => finish(true), 8000);
    try { sound.load(); } catch { finish(true); }
    return entry;
  }

  /** Warm once outside the answer handler; muted sessions do not download FX. */
  async init(retryFailed = false): Promise<void> {
    await this.preload(Object.keys(SOUND_CATALOGUE) as SoundEffect[], retryFailed);
  }

  /** Home needs navigation, invitations and rewards; gameplay warms on intent. */
  async initInterface(retryFailed = false): Promise<void> {
    await this.preload((Object.keys(SOUND_CATALOGUE) as SoundEffect[]).filter(effect => {
      const group = SOUND_CATALOGUE[effect].group;
      return group === 'ui' || group === 'challenge' || group === 'reward'
        || effect === 'matchFound' || effect === 'countdown' || effect === 'tournamentIntro';
    }), retryFailed);
  }

  private async preload(effects: SoundEffect[], retryFailed = false): Promise<void> {
    this.connect();
    // Remember intent even while suspended so pageshow can finish warmup.
    effects.forEach(effect => this.requested.add(effect));
    if (!isAudioPageActive() || !useSettingsStore.getState().settings.soundEffectsEnabled) return;
    const unique = new Map(effects.map(effect => [SOUND_CATALOGUE[effect].src, effect]));
    await Promise.all([...unique.values()].map(effect => this.load(effect, retryFailed).ready));
  }

  play(effect: SoundEffect, rate = 1): void { this.playWithVolume(effect, 100, rate); }

  playWithVolume(effect: SoundEffect, volumePercent: number, rate = 1): void {
    const { settings } = useSettingsStore.getState();
    if (!settings.soundEffectsEnabled || settings.soundEffectsVolume <= 0 || !isAudioPageActive()) return;
    try {
      this.connect();
      const { sound } = this.load(effect);
      // Loading/decoding never holds gameplay or creates a delayed playback queue.
      if (sound.state() !== 'loaded' || !Howler.usingWebAudio) return;
      const definition = SOUND_CATALOGUE[effect];
      const now = performance.now();
      if (Howler.ctx?.state !== 'running') {
        // Howler suspends after idle time. A fresh server event may wake an
        // engine that the user already unlocked, without waiting for another tap.
        if (this.unlocked) this.wake();
        // A first tap can precede completion of the browser's gesture unlock.
        // Keep only that fresh cue, for at most 120ms; never wait for downloads.
        if (this.unlocking) {
          const token = Symbol();
          this.waiting.set(definition.group, { token, effect });
          void this.unlocking.then(() => {
            if (this.waiting.get(definition.group)?.token !== token) return;
            this.waiting.delete(definition.group);
            if (performance.now() - now <= 120 && Howler.ctx?.state === 'running') this.playWithVolume(effect, volumePercent, rate);
          });
        }
        return;
      }
      const last = this.lastPlayed.get(definition.group);
      if (last?.src === definition.src && now - last.at < 70) return;
      this.stopGroup(definition.group);
      const gain = definition.gain * unit(volumePercent);
      sound.volume(unit(settings.soundEffectsVolume) * gain);
      const id = sound.play();
      if (typeof id !== 'number') return;
      // Change this voice only; pooled sounds must reset to normal on reuse.
      const playbackRate = Number.isFinite(rate) ? Math.max(.75, Math.min(1.5, rate)) : 1;
      sound.rate(playbackRate, id);
      this.active.set(definition.group, { sound, id, effect, gain });
      this.lastPlayed.set(definition.group, { src: definition.src, at: now });
      if (definition.group === 'answer' && gain > 0) {
        this.answerQuietUntil = now + sound.duration(id) * 1000 / playbackRate + ANSWER_QUIET_GAP_MS;
      }
    } catch { /* Audio is optional; browser/audio failures cannot interrupt actions. */ }
  }

  /** Remember even muted/hidden events so a remount never replays old feedback. */
  playOnce(effect: SoundEffect, key: string): void {
    if (this.presented.has(key)) return;
    this.presented.add(key);
    if (this.presented.size > 160) this.presented.delete(this.presented.values().next().value!);
    this.play(effect);
  }

  /** Answer feedback has priority; intro and question share one opening cue. */
  playRoundTransition(effect: RoundTransition, key: string): void {
    for (const group of ['receipt', 'warning', 'score'] as const) this.stopGroup(group);
    if (this.presented.has(key)) return;
    const answer = this.active.get('answer');
    if (performance.now() < this.answerQuietUntil || (answer && answer.gain > 0 && answer.sound.playing(answer.id))) return;
    // Skip a crowded intro without queuing audio or delaying the round. The
    // question may supply the opening cue when the answer has finished.
    this.playOnce(effect, key);
  }

  stop(effect: SoundEffect): void {
    const group = SOUND_CATALOGUE[effect].group;
    if (this.waiting.get(group)?.effect === effect) this.waiting.delete(group);
    if (this.active.get(group)?.effect === effect) this.stopGroup(group);
  }
  stopGroup(group: Group): void {
    if (group === 'answer') this.answerQuietUntil = -Infinity;
    this.waiting.delete(group);
    const item = this.active.get(group);
    this.active.delete(group);
    if (item) { try { item.sound.stop(item.id); } catch { /* Optional feedback. */ } }
  }
  stopRound(): void {
    for (const group of ['flow', 'answer', 'receipt', 'warning', 'score'] as const) this.stopGroup(group);
  }
  /** Clear the old scene while letting the button that changed it finish. */
  stopScene(): void {
    for (const group of this.active.keys()) if (group !== 'ui') this.stopGroup(group);
    for (const group of this.waiting.keys()) if (group !== 'ui') this.waiting.delete(group);
  }
  stopAll(): void {
    for (const group of this.active.keys()) this.stopGroup(group);
    this.waiting.clear();
  }
  /** Establish permission on a gesture; later fresh cues may resume after idle. */
  unlock(): void {
    if (!isAudioPageActive() || !useSettingsStore.getState().settings.soundEffectsEnabled) return;
    this.wake();
  }
  private wake(): void {
    const context = Howler.ctx;
    if (!context || context.state === 'closed') return;
    if (context.state === 'running') { this.unlocked = true; return; }
    if (this.unlocking && performance.now() - this.unlockStartedAt < 120) return;
    const generation = this.generation;
    this.unlockStartedAt = performance.now();
    try {
      const attempt = context.resume().then(() => {
        if (generation === this.generation && context === Howler.ctx && context.state === 'running') this.unlocked = true;
      }).catch(() => {}).finally(() => { if (this.unlocking === attempt) this.unlocking = null; });
      this.unlocking = attempt;
    } catch { /* A rejected gesture must not interrupt the click handler. */ }
  }
  destroy(): void {
    this.generation++;
    this.unlocking = null;
    this.unlocked = false;
    this.stopAll();
    for (const entry of this.sources.values()) {
      entry.settle();
      try { entry.sound.unload(); } catch { /* Release the remaining sources too. */ }
    }
    this.sources.clear();
    this.requested.clear();
    this.lastPlayed.clear();
    this.presented.clear();
    this.unsubscribe?.(); this.unsubscribe = null;
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.visibility);
    window.removeEventListener('pageshow', this.visibility);
    window.removeEventListener('online', this.recover);
  }
}

export const soundManager = new SoundManager();
if (import.meta.hot) import.meta.hot.dispose(() => soundManager.destroy());
export function playSound(effect: SoundEffect): void { soundManager.play(effect); }
export default soundManager;
