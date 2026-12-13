import { MUSIC_GAIN, MUSIC_SOURCES, type MusicContext } from './soundCatalogue';
import { isAudioPageActive } from './audioLifecycle';

export const BACKGROUND_MUSIC_SRC = MUSIC_SOURCES.ranked;
// A tiny silent WAV primes the same media element during a real user gesture.
// No music is downloaded in menus, and no audible sound is used for unlocking.
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==';
const volumeOf = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(100, value)) / 100 : 0;

/** One streamed element with its own gain; music is never decoded into the FX cache. */
class MusicManager {
  private track: HTMLAudioElement | null = null;
  private context: MusicContext | null = null;
  private output: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private gain: GainNode | null = null;
  private enabled = false;
  private unlocked = false;
  private wantsPlayback = false;
  private volume = .1;
  private pending: Promise<void> | null = null;
  private priming = false;
  private primed = false;
  private epoch = 0;
  private retryAt = 0;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;

  /** Borrow the menu's idle channel. A real game context always supersedes the sample. */
  preview(finished: () => void): () => void {
    if (this.context || !this.enabled || !this.volume || !isAudioPageActive()) {
      finished();
      return () => {};
    }
    this.setContext('ranked');
    this.unlock();
    const stop = () => {
      if (this.previewTimer !== timer) return;
      this.setContext(null);
      finished();
    };
    const timer = this.previewTimer = setTimeout(stop, 3000);
    return stop;
  }

  private allowed() { return this.enabled && this.unlocked && this.volume > 0 && isAudioPageActive() && !!this.context; }

  configure(context: MusicContext | null, enabled: boolean, volumePercent: number): void {
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    if (this.context !== context) this.releaseSource();
    this.context = context;
    this.enabled = enabled;
    this.volume = volumeOf(volumePercent);
    this.applyVolume();
    if (this.allowed()) this.play(); else this.pause();
  }
  setContext(context: MusicContext | null): void { this.configure(context, this.enabled, this.volume * 100); }
  setEnabled(enabled: boolean): void { this.configure(this.context, enabled, this.volume * 100); }
  setVolume(volumePercent: number): void { this.configure(this.context, this.enabled, volumePercent); }

  private ensureOutput(): HTMLAudioElement {
    if (this.track) return this.track;
    let track = new Audio();
    track.preload = 'metadata';
    track.loop = true;
    this.track = track;
    try {
      const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const output = new AudioContextClass();
        this.output = output;
        const gain = output.createGain();
        this.gain = gain;
        gain.gain.value = 0;
        const source = output.createMediaElementSource(track);
        this.source = source;
        source.connect(gain);
        gain.connect(output.destination);
      }
    } catch {
      this.source?.disconnect(); this.gain?.disconnect();
      void this.output?.close().catch(() => {});
      this.output = null; this.source = null; this.gain = null;
      // A connected media element cannot be attached to another context.
      // Restore a native element if setting up the gain path failed midway.
      track = new Audio();
      track.preload = 'metadata';
      track.loop = true;
      this.track = track;
    }
    this.applyVolume();
    return track;
  }

  private applyVolume(): void {
    if (!this.track) return;
    const volume = this.volume * (this.context ? MUSIC_GAIN[this.context] : 1);
    // iOS may ignore HTMLMediaElement.volume. GainNode controls the streamed
    // music independently of the device's volume and the effects channel.
    if (this.gain && this.output) {
      this.track.volume = 1;
      const level = this.enabled && !this.priming ? volume : 0;
      this.gain.gain.cancelScheduledValues(this.output.currentTime);
      this.gain.gain.setTargetAtTime(level, this.output.currentTime, .015);
    } else {
      this.track.volume = this.enabled && !this.priming ? volume : 0;
      this.track.muted = !this.enabled || this.priming || this.track.volume > volume + .01;
    }
  }

  private resumeOutput(): void {
    if (this.output?.state !== 'closed') void this.output?.resume().catch(() => {});
  }

  /** Prepare during a gesture, including before an asynchronous match start. */
  unlock(enabled = this.enabled): void {
    if (!enabled || !isAudioPageActive()) return;
    this.unlocked = true;
    try {
      const track = this.ensureOutput();
      if (this.allowed()) { this.play(); return; }
      if (this.primed || this.priming || track.getAttribute('src')) return;
      this.resumeOutput();
      const epoch = ++this.epoch;
      this.priming = true;
      this.applyVolume();
      track.src = SILENCE;
      track.loop = false;
      const finish = (played: boolean) => {
        if (epoch !== this.epoch || this.track !== track) return;
        this.primed = played;
        this.releaseSource();
        if (this.allowed()) this.play(); else this.pause();
      };
      void track.play().then(() => finish(true), () => finish(false));
    } catch { /* Gesture/autoplay support must not interrupt the UI. */ }
  }

  play(): void {
    if (!this.allowed()) return;
    try {
      const track = this.ensureOutput();
      this.wantsPlayback = true;
      this.resumeOutput();
      const src = MUSIC_SOURCES[this.context!];
      if (track.getAttribute('src') !== src) {
        this.releaseSource();
        this.wantsPlayback = true;
        track.src = src;
        track.loop = true;
        this.applyVolume();
      }
      if (track.error) {
        if (performance.now() < this.retryAt) return;
        this.retryAt = performance.now() + 5000;
        track.load();
      }
      if (!track.paused || this.pending) return;
      const epoch = this.epoch;
      const attempt: Promise<void> = track.play().then(() => {
        if (epoch !== this.epoch) return;
        this.primed = true;
        if (!this.wantsPlayback || !this.allowed()) this.pause();
      }).catch(() => { /* Retry only on a later gesture, connection return or visibility event. */ })
        .finally(() => { if (this.pending === attempt) this.pending = null; });
      this.pending = attempt;
    } catch { /* Playback is optional. */ }
  }
  pause(): void {
    this.epoch++;
    this.wantsPlayback = false;
    this.pending = null;
    if (this.priming) this.releaseSource();
    try { this.track?.pause(); } catch { /* Optional audio. */ }
    const output = this.output;
    if (output && output.state !== 'closed') void output.suspend().then(() => {
      // A rapid return can arrive before the asynchronous suspend completes.
      if (output === this.output && this.wantsPlayback && this.allowed()) this.resumeOutput();
    }).catch(() => {});
  }
  private releaseSource(): void {
    this.epoch++;
    this.pending = null;
    this.priming = false;
    this.retryAt = 0;
    if (!this.track) return;
    this.track.pause();
    this.track.removeAttribute('src');
    this.track.load();
  }
  destroy(): void {
    if (this.previewTimer !== null) clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pause(); this.releaseSource();
    this.source?.disconnect(); this.gain?.disconnect();
    void this.output?.close().catch(() => {});
    this.output = null; this.source = null; this.gain = null; this.track = null;
    this.context = null; this.enabled = false; this.unlocked = false; this.primed = false;
  }
}

export const musicManager = new MusicManager();
if (import.meta.hot) import.meta.hot.dispose(() => musicManager.destroy());
export default musicManager;
