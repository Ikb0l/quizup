import type { createRevealMotion } from './revealMotion';

export function questionAreaBounds(root: Element) {
  const area = root.querySelector('.duel-question-layout')?.getBoundingClientRect();
  return area?.width ? area : root.querySelector('.duel-answer-stage')?.getBoundingClientRect();
}

/** During reveal the question area hosts the celebration; answer targets never move. */
export function measureMoment(root: Element, bounds: DOMRect) {
  const header = root.querySelector('.duel-header')?.getBoundingClientRect();
  const board = root.querySelector('.duel-scoreboard')?.getBoundingClientRect();
  const question = questionAreaBounds(root);
  const answers = root.querySelector('.duel-answers')?.getBoundingClientRect();
  const avatar = root.querySelector('.duel-portrait__momentum, .duel-portrait')?.getBoundingClientRect();
  const bottom = Math.min(bounds.bottom, window.innerHeight) - 12;
  const side = !!(board && question && board.right <= question.left && bottom - board.bottom >= 80);
  const left = side ? board!.left : question?.left ?? bounds.left;
  const right = side ? board!.right : question?.right ?? bounds.right;
  const end = side ? bottom : Math.min(bottom, (answers?.top ?? bottom) - 12);
  const start = Math.max((header?.bottom ?? bounds.top) + 4,
    (board?.bottom ?? bounds.top) + 8);
  const height = Math.max(40, Math.min(250, end - start));
  const width = Math.max(120, Math.min(460, right - left - 16));
  const x = (left + right) / 2, y = end - height / 2;
  const wide = height < 128;
  return { x, y, width, height, side, wide, fontSize: Math.min(wide ? 96 : 132, Math.max(40, height * (wide && !side ? .8 : .51))),
    destinationX: avatar ? avatar.left + avatar.width / 2 - x : 0,
    destinationY: avatar ? avatar.top + avatar.height / 2 - y : -70 };
}

export function animateMoment(celebration: HTMLElement, placement: ReturnType<typeof measureMoment>, bounds: DOMRect,
  root: Element, timeline: ReturnType<typeof createRevealMotion>, windowMs: number, tier: number, startAt = 0) {
  const budget = windowMs - startAt;
  const play: typeof timeline.play = (node, frames, duration, delay = 0) => timeline.play(node, frames, duration, delay + startAt);
  const burst: typeof timeline.burst = (node, radius, duration, delay = 0) => timeline.burst(node, radius, duration, delay + startAt);
  celebration.dataset.placement = placement.side ? 'side' : 'center';
  celebration.dataset.layout = placement.wide ? placement.side ? 'short-side' : 'wide' : 'stack';
  celebration.style.left = `${placement.x - bounds.left}px`;
  celebration.style.top = `${placement.y - bounds.top}px`;
  celebration.style.width = `${placement.width}px`;
  celebration.style.height = `${placement.height}px`;
  celebration.style.setProperty('--moment-number-size', `${placement.fontSize}px`);
  celebration.style.setProperty('--moment-title-size', `${Math.min(30, Math.max(17, placement.width / 12))}px`);
  const short = budget < 320;
  play(celebration, [
    { opacity: 0 }, { opacity: 1, offset: .1 }, { opacity: 1, offset: .8 }, { opacity: 0 },
  ], budget);
  // Fade only already-revealed question copy; restore it when this timeline ends/cancels.
  if (!placement.side) for (const node of root.querySelectorAll('.duel-question-copy, .question-image')) {
    play(node, [{ opacity: 1 }, { opacity: 0, offset: .1 }, { opacity: 0, offset: .72 }, { opacity: 1 }], budget);
  }
  play(celebration.querySelector('.match-streak-celebration__core'), short ? [
    { opacity: 0 }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .75 }, { opacity: 0 },
  ] : [
    { transform: 'scale(.55) translateY(12px)', opacity: 0 },
    { transform: 'scale(1.06) translateY(0)', opacity: 1, offset: .16 },
    { transform: 'scale(1)', opacity: 1, offset: .3 },
    { transform: 'scale(1)', opacity: 1, offset: .69 },
    { transform: `translate(${placement.destinationX}px, ${placement.destinationY}px) scale(.16)`, opacity: 0 },
  ], budget);
  play(celebration.querySelector('.match-streak-celebration__aura'), [
    { opacity: 0, transform: 'scale(.55)' }, { opacity: .95, transform: 'scale(1)', offset: .16 },
    { opacity: .6, transform: 'scale(1.04)', offset: .6 }, { opacity: 0, transform: 'scale(1.1)' },
  ], budget * .8);
  if (short) return;
  celebration.querySelectorAll('.match-streak-celebration__ring').forEach((ring, index) => play(ring, [
    { opacity: 0, transform: 'scale(.3) rotate(-12deg)' },
    { opacity: .8, transform: 'scale(.75) rotate(-4deg)', offset: .2 },
    { opacity: 0, transform: 'scale(1.12) rotate(8deg)' },
  ], budget * .75, index * budget * .09));
  play(celebration.querySelector('.match-streak-celebration__fire'), [
    { opacity: 0, transform: 'translateX(-50%) scale(.5)' },
    { opacity: .75, transform: 'translateX(-50%) scale(1)', offset: .2 },
    { opacity: 0, transform: 'translateX(-50%) scale(1.14)' },
  ], budget * .8);
  play(celebration.querySelector('.match-streak-celebration__crest'), [
    { opacity: 0, transform: 'scaleX(.15)' }, { opacity: .95, transform: 'scaleX(1)', offset: .2 },
    { opacity: .75, transform: 'scaleX(1)', offset: .65 }, { opacity: 0, transform: 'scaleX(1.05)' },
  ], budget * .82);
  burst(celebration, placement.width * .43, budget * .75, budget * .08);
  if (tier >= 3) play(root.querySelector('.match-milestone-edge'), [
    { opacity: 0 }, { opacity: .6, offset: .15 }, { opacity: 0 },
  ], Math.min(500, budget * .65));
  play(root.querySelector('.duel-portrait__momentum'), [
    { transform: 'translateX(-50%) scale(1)' }, { transform: 'translateX(-50%) scale(1.25)', offset: .4 },
    { transform: 'translateX(-50%) scale(1)' },
  ], budget * .2, budget * .8);
}
