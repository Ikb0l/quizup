/** Reveal durations used by the runtime presets and the admin draft preview. */
export function presetRevealDelayMs(mode: 'ranked' | 'practice' | 'tournament', preset: string): number {
  if (preset === 'classic') return 5000;
  if (preset === 'balanced') return 700;
  if (preset === 'fast') return 320;
  return mode === 'ranked' ? 250 : 120;
}

export function presetCountdownSeconds(mode: 'ranked' | 'practice' | 'tournament', preset: string): number {
  if (preset === 'classic') return 3;
  if (preset === 'balanced') return 2;
  return preset === 'turbo' && mode !== 'ranked' ? 0 : 1;
}
