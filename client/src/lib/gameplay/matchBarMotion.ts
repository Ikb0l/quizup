import type { createRevealMotion } from './revealMotion';

type Timeline = ReturnType<typeof createRevealMotion>;

/** Result reactions share the score timeline and never own gameplay state. */
export function animatePortraits(players: HTMLElement[], timeline: Timeline, landing: number, punch: number) {
  for (const player of players) {
    const portrait = player.querySelector<HTMLElement>('.duel-portrait');
    const body = portrait?.querySelector('.duel-portrait__body');
    const result = portrait?.dataset.result;
    // A neutral afterglow can fade behind the previous frame. The crown
    // and fire always belong to the new leader from the very first paint.
    timeline.play(portrait?.querySelector('.duel-portrait__leader[data-outgoing]'), [
      { opacity: .7 }, { opacity: 0 },
    ], 180);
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
    }
    if (result) timeline.play(portrait?.querySelector('.duel-portrait__result'), [
      { opacity: 0, transform: 'scale(.96)' },
      { opacity: result === 'timeout' ? .45 : .95, transform: 'scale(1.03)', offset: .2 },
      { opacity: 0, transform: 'scale(1.16)' },
    ], punch, result === 'correct' ? landing : 0);
  }
}

export function animateAnswerBurst(burst: HTMLElement | null, origin: DOMRect, bounds: DOMRect, timeline: Timeline) {
  if (!burst || origin.width <= 0 || origin.top < Math.max(0, bounds.top) || origin.bottom > Math.min(window.innerHeight, bounds.bottom)) return;
  burst.style.left = `${origin.left - bounds.left}px`;
  burst.style.top = `${origin.top - bounds.top}px`;
  burst.style.width = `${origin.width}px`;
  burst.style.height = `${origin.height}px`;
  timeline.play(burst.querySelector('.duel-answer-burst__outline'), [
    { opacity: 0 }, { opacity: .9, offset: .15 }, { opacity: 0 },
  ], 640);
  // Tiny stars travel on the border only. They never cross the answer copy.
  burst.querySelectorAll('.duel-answer-burst__spark').forEach((spark, index) => {
    const travel = index === 0 ? -origin.width + 12 : (index === 1 ? 1 : -1) * (origin.width / 2 - 8);
    timeline.play(spark, [
      { opacity: 0, transform: `translateX(${travel}px) scale(.2)` },
      { opacity: 1, offset: .4 },
      { opacity: 0, transform: 'translateX(0) scale(1.05)' },
    ], 460, index === 1 ? 65 : 0);
  });
}

export function animateRailGain(rail: HTMLElement, before: number, after: number, timeline: Timeline, chargeDuration: number, landing: number, punch: number, streak: boolean) {
  const { play } = timeline;
  play(rail.querySelector('span'), [
    { transform: `scaleY(${before})` }, { transform: `scaleY(${after})` },
  ], chargeDuration);
  play(rail.querySelector('.duel-score-rail__level'), [
    { transform: `translateY(${(1 - before) * 100}%)` }, { transform: `translateY(${(1 - after) * 100}%)` },
  ], chargeDuration);
  play(rail.querySelector('.duel-score-rail__cap'), [
    { opacity: .7, transform: 'scaleX(.7)' }, { opacity: 1, transform: 'scaleX(1.5)', offset: .25 }, { opacity: 1, transform: 'scaleX(1)' },
  ], punch, landing);
  play(rail.querySelector('.duel-score-rail__cap > b'), [
    { opacity: 0, transform: 'scale(.25)' }, { opacity: .9, transform: 'scale(1)', offset: .22 },
    { opacity: .8, transform: 'scale(.92)', offset: .76 }, { opacity: 0, transform: 'scale(.5)' },
  ], landing + punch);
  rail.style.setProperty('--gain-base', before * 100 + '%');
  rail.style.setProperty('--gain-end', (1 - after) * 100 + '%');
  play(rail.querySelector('.duel-score-rail__shine'), [
    { opacity: 0, clipPath: `inset(${(1 - before) * 100}% 0 ${before * 100}%)` },
    { opacity: .92, offset: .3 },
    { opacity: 0, clipPath: `inset(${(1 - after) * 100}% 0 ${before * 100}%)` },
  ], chargeDuration);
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
