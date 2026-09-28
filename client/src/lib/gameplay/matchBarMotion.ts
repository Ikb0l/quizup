import type { createRevealMotion } from './revealMotion';

type Timeline = ReturnType<typeof createRevealMotion>;

/** Result reactions share the score timeline and never own gameplay state. */
export function animatePortraits(players: HTMLElement[], timeline: Timeline, landing: number, punch: number) {
  for (const player of players) {
    const portrait = player.querySelector<HTMLElement>('.duel-portrait');
    const body = portrait?.querySelector('.duel-portrait__body');
    const result = portrait?.dataset.result;
    if (result === 'correct') {
      timeline.play(body, [
        { transform: 'scale(1)' }, { transform: 'scale(1.065)', offset: .3 },
        { transform: 'scale(.985)', offset: .7 }, { transform: 'scale(1)' },
      ], punch, landing);
      timeline.play(portrait?.querySelector('.duel-portrait__streak'), [
        { opacity: 0, transform: 'rotate(-95deg) scale(.95)' },
        { opacity: 1, transform: 'rotate(-15deg) scale(1.03)', offset: .25 },
        { opacity: 0, transform: 'rotate(110deg) scale(1.16)' },
      ], punch, landing);
    } else if (result === 'wrong') {
      timeline.play(body, [
        { transform: 'translateX(0)' }, { transform: 'translateX(-2px) rotate(-2deg)' },
        { transform: 'translateX(2px) rotate(1deg)' }, { transform: 'none' },
      ], 210);
    }
    if (result) timeline.play(portrait?.querySelector('.duel-portrait__result'), [
      { opacity: 0, transform: 'scale(.96)' },
      { opacity: result === 'timeout' ? .45 : .95, transform: 'scale(1.03)', offset: .2 },
      { opacity: 0, transform: 'scale(1.16)' },
    ], punch, result === 'correct' ? landing : 0);
    if (portrait?.dataset.leadEnter) timeline.play(portrait.querySelector('.duel-portrait__flare'), [
      { opacity: 0, transform: 'scale(.65) rotate(-15deg)' },
      { opacity: .85, transform: 'scale(1.15) rotate(0)', offset: .2 },
      { opacity: 0, transform: 'scale(1.45) rotate(12deg)' },
    ], punch, landing);
    timeline.play(portrait?.querySelector('.duel-portrait__leader[data-outgoing]'), [
      { opacity: .8, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.82) translateY(3px)' },
    ], 200);
  }
}

export function animateAnswerBurst(burst: HTMLElement | null, origin: DOMRect, bounds: DOMRect, timeline: Timeline, energetic: boolean) {
  if (!burst || origin.width <= 0 || origin.top < Math.max(0, bounds.top) || origin.bottom > Math.min(window.innerHeight, bounds.bottom)) return;
  burst.style.left = `${origin.left - bounds.left}px`;
  burst.style.top = `${origin.top - bounds.top}px`;
  burst.style.width = `${origin.width}px`;
  burst.style.height = `${origin.height}px`;
  timeline.play(burst.querySelector('.duel-answer-burst__outline'), [
    { opacity: 0, transform: 'scale(1)' },
    { opacity: energetic ? .95 : .45, transform: 'scale(1)', offset: .1 },
    { opacity: 0, transform: `scale(${1 + 14 / origin.width}, ${1 + 8 / origin.height})` },
  ], 400);
  if (!energetic) return;
  burst.querySelectorAll('.duel-answer-burst__edge').forEach((edge, index) => timeline.play(edge, [
    { opacity: 0, transform: 'scaleX(.08)' },
    { opacity: 1, transform: 'scaleX(.85)', offset: .3 },
    { opacity: 0, transform: `scaleX(1.04) translateX(${index ? -5 : 5}px)` },
  ], 350));
  burst.querySelectorAll('.duel-answer-burst__spark').forEach((spark, index) => {
    const dx = index % 2 ? 20 : -20, dy = index < 2 ? -7 : 7;
    timeline.play(spark, [
      { opacity: 0, transform: 'scaleX(.3)' },
      { opacity: 1, transform: `translate(${dx * .25}px, ${dy * .25}px) scaleX(1.1)`, offset: .18 },
      { opacity: 0, transform: `translate(${dx}px, ${dy}px) rotate(${index % 2 ? -25 : 25}deg) scaleX(.2)` },
    ], 380);
  });
}

export function animateRailGain(rail: HTMLElement, before: number, after: number, timeline: Timeline, chargeDuration: number, landing: number, punch: number, streak: boolean) {
  const gain = rail.querySelector<HTMLElement>('.duel-score-rail__gain');
  if (gain && after > before) {
    gain.style.top = `calc(2px + (100% - 4px) * ${1 - after})`;
    gain.style.bottom = `calc(2px + (100% - 4px) * ${before})`;
    timeline.play(gain, [{ opacity: 0 }, { opacity: .9, offset: .25 }, { opacity: 0 }], punch, landing);
  }
  // Mark only divisions crossed by the authoritative gain, once the fill settles.
  rail.querySelectorAll<HTMLElement>('[data-threshold]').forEach(tick => {
    const threshold = Number(tick.dataset.threshold);
    if (before >= threshold || after < threshold) return;
    tick.querySelectorAll('b').forEach((spark, index) => timeline.play(spark, [
      { opacity: 0, transform: 'translateX(0) scaleX(.4)' },
      { opacity: 1, transform: `translateX(${index ? 2 : -2}px) scaleX(1)`, offset: .2 },
      { opacity: 0, transform: `translateX(${index ? 8 : -8}px) scaleX(.3)` },
    ], punch, chargeDuration));
  });
  if (streak) timeline.play(rail.querySelector('.duel-score-rail__streak > b'), [
    { opacity: 0, transform: 'translateY(80%)' },
    { opacity: 1, transform: 'translateY(10%)', offset: .35 },
    { opacity: 0, transform: 'translateY(-80%)' },
  ], punch, landing);
}
