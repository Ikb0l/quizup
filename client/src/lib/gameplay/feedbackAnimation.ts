import { feedbackTiming, type FeedbackProfile } from './matchFeedback';

/** Let the last bonus leave the answer before the central artwork
 * enters. Keep the whole sequence within the original reveal window. */
export function celebrationTiming(remainingMs: number, profile: FeedbackProfile, chaseLandingMs = 0) {
  const timing = feedbackTiming(remainingMs, profile);
  if (!timing.full || !chaseLandingMs) return timing;
  const available = remainingMs - timing.entranceMs - timing.exitMs;
  // Keep the configured hold on long milestone reveals.
  const reserve = available >= profile.headlineHoldMs + timing.leadInMs ? profile.headlineHoldMs : 250;
  const leadInMs = Math.max(timing.leadInMs, Math.min(chaseLandingMs * .7, available - reserve));
  const holdMs = Math.min(timing.holdMs, available - leadInMs);
  return { ...timing, leadInMs, holdMs, durationMs: timing.entranceMs + holdMs + timing.exitMs };
}

type Timing = ReturnType<typeof celebrationTiming>;

/** Shared by gameplay and admin audition. Numeric bursts fit the remaining reveal time. */
export function animateFeedbackHeadline(node: HTMLElement, timing: Timing): Animation | null {
  if (!timing.full || typeof node.animate !== 'function') return null;
  return node.animate([
    { opacity: 0, transform: 'translate(-50%, -45%) scale(.3) rotate(-7deg)' },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1.12)', offset: timing.entranceMs * .7 / timing.durationMs },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: timing.entranceMs / timing.durationMs },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: (timing.entranceMs + timing.holdMs) / timing.durationMs },
    { opacity: 0, transform: 'translate(-50%, -50%) scale(.985)' },
  ], { duration: timing.durationMs, delay: timing.leadInMs, easing: 'linear' });
}

export function fadeBehindFeedback(node: Element, timing: Timing): Animation | null {
  if (!timing.full || typeof node.animate !== 'function') return null;
  const duration = timing.leadInMs + timing.durationMs;
  return node.animate([
    { opacity: 1 }, { opacity: 0, offset: Math.min(120, timing.leadInMs) / duration },
    { opacity: 0, offset: 1 - timing.exitMs / duration }, { opacity: 1 },
  ], { duration, easing: 'linear' });
}

/** The same clock drives the expanding rings and outward sparks in the live match and preview. */
export function animateFeedbackAccents(node: HTMLElement, timing: Timing): Animation[] {
  if (!timing.full) return [];
  const animations: Animation[] = [];
  const duration = timing.durationMs;
  const delay = timing.leadInMs;
  const pop = Math.min(duration, 510);
  const crest = node.querySelector('.feedback-headline__crest');
  if (crest && !node.querySelector('[data-intensity="subtle"]')) animations.push(crest.animate([
    { transform: 'scale(.56) rotate(-15deg)' },
    { transform: 'scale(1.14) rotate(6deg)', offset: .34 },
    { transform: 'scale(.96) rotate(-3deg)', offset: .62 },
    { transform: 'scale(1) rotate(0deg)' },
  ], { duration: pop, delay, easing: 'ease-out' }));
  const wings = node.querySelector('.feedback-wings');
  if (wings) animations.push(wings.animate([
    { opacity: 0, transform: 'scale(.15,.6)' },
    { opacity: 1, transform: 'scale(1.05,1.08)', offset: .55 },
    { opacity: 1, transform: 'scale(.98,.95)', offset: .8 },
    { opacity: 1, transform: 'scale(1)' },
  ], { duration: pop, delay, easing: 'ease-out' }));
  const rays = node.querySelectorAll('.feedback-headline__rays > b');
  rays.forEach((ray, i) => {
    const angle = i * Math.PI * 2 / rays.length;
    const at = (radius: number, scale: number) =>
      `translate(${Math.cos(angle) * radius}cqw,${Math.sin(angle) * radius}cqh) rotate(${angle}rad) scale(${scale})`;
    animations.push(ray.animate([
      { opacity: 0, transform: at(12, .2) },
      { opacity: 1, transform: at(31, 1), offset: .22 },
      { opacity: 0, transform: at(43 + (i % 3) * 2, .2) },
    ], { duration: Math.min(1060, duration - 110), delay: delay + (i % 3) * 55, easing: 'ease-out' }));
  });
  const orbit = node.querySelector('.feedback-headline__orbit');
  if (orbit) animations.push(orbit.animate([
    { opacity: 0, transform: 'scale(.4) rotate(-22deg)' },
    { opacity: 1, transform: 'scale(.94) rotate(-4deg)', offset: .2 },
    { opacity: .72, transform: 'scale(.99) rotate(4deg)', offset: .8 },
    { opacity: 0, transform: 'scale(1)' },
  ], { duration, delay, easing: 'ease-out' }));
  return animations;
}
