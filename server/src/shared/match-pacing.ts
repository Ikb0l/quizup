/** Reveal durations used by the runtime presets and the admin draft preview. */
export function presetRevealDelayMs(mode: 'ranked' | 'practice' | 'tournament', preset: string): number {
  if (preset === 'classic') return 5000;
  if (preset === 'balanced') return 700;
  if (preset === 'fast') return 320;
  return mode === 'ranked' ? 250 : 120;
}
