import { feedbackTiming, type FeedbackProfile } from './matchFeedback';

/** Shared by gameplay and admin audition. Numeric bursts fit the remaining reveal time. */
export function animateFeedbackHeadline(node: HTMLElement, remainingMs: number, profile: FeedbackProfile): Animation | null {
  const timing = feedbackTiming(remainingMs, profile);
  if (!timing.full || typeof node.animate !== 'function') return null;
  return node.animate([
    { opacity: 0, transform: 'translate(-50%, -45%) scale(.3) rotate(-7deg)' },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1.12) rotate(2deg)', offset: timing.entranceMs * .7 / timing.durationMs },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: timing.entranceMs / timing.durationMs },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: (timing.entranceMs + timing.holdMs) / timing.durationMs },
    { opacity: 0, transform: 'translate(-50%, -50%) scale(.985)' },
  ], { duration: timing.durationMs, delay: timing.leadInMs, easing: 'linear' });
}

export function fadeBehindFeedback(node: Element, remainingMs: number, profile: FeedbackProfile): Animation | null {
  const timing = feedbackTiming(remainingMs, profile);
  if (!timing.full || typeof node.animate !== 'function') return null;
  return node.animate([
    { opacity: 1 }, { opacity: 0, offset: timing.entranceMs / timing.durationMs },
    { opacity: 0, offset: (timing.entranceMs + timing.holdMs) / timing.durationMs }, { opacity: 1 },
  ], { duration: timing.durationMs, delay: timing.leadInMs, easing: 'linear' });
}

/** The same clock drives the expanding rings and outward sparks in the live match and preview. */
export function animateFeedbackAccents(node: HTMLElement, remainingMs: number, profile: FeedbackProfile): Animation[] {
  const timing = feedbackTiming(remainingMs, profile);
  if (!timing.full) return [];
  const animations: Animation[] = [];
  node.querySelectorAll('.feedback-headline__shockwave').forEach((ring, i) => animations.push(ring.animate([
    { opacity: 0, transform: 'translate(-50%, -50%) scale(.2)' },
    { opacity: .8, transform: 'translate(-50%, -50%) scale(.65)', offset: .15 },
    { opacity: 0, transform: 'translate(-50%, -50%) scale(1.5)' },
  ], { duration: Math.min(650, timing.durationMs - i * 100), delay: timing.leadInMs + i * 100, easing: 'ease-out' })));
  const rays = node.querySelectorAll('.feedback-headline__rays > b');
  rays.forEach((ray, i) => animations.push(ray.animate([
    { opacity: 0, transform: `rotate(${i * 360 / rays.length}deg) translateX(30px) scaleX(.2)` },
    { opacity: 1, transform: `rotate(${i * 360 / rays.length}deg) translateX(90px) scaleX(1.4)`, offset: .2 },
    { opacity: 0, transform: `rotate(${i * 360 / rays.length}deg) translateX(165px) scaleX(.2)` },
  ], { duration: Math.min(800, timing.durationMs - 50), delay: timing.leadInMs + 50, easing: 'ease-out' })));
  const orbit = node.querySelector('.feedback-headline__orbit');
  if (orbit) animations.push(orbit.animate([
    { opacity: 0, transform: 'scale(.4) rotate(-80deg)' },
    { opacity: .9, transform: 'scale(1) rotate(-10deg)', offset: .2 },
    { opacity: .65, transform: 'scale(1.05) rotate(50deg)', offset: .75 },
    { opacity: 0, transform: 'scale(1.2) rotate(80deg)' },
  ], { duration: timing.durationMs, delay: timing.leadInMs, easing: 'ease-out' }));
  return animations;
}
