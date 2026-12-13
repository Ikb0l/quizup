const peakScale = 1.12;

/** Anchor to the whole screen, even with the scoreboard in a side column. */
export function measureMoment(root: Element, bounds: DOMRect) {
  const board = root.querySelector('.duel-scoreboard')?.getBoundingClientRect();
  const x = window.innerWidth / 2, y = window.innerHeight / 2;
  const split = !!board && board.right < x;
  const halfWidth = Math.min(x, x - bounds.left, bounds.right - x);
  const halfHeight = Math.min(y, y - bounds.top, bounds.bottom - y);
  const clearance = !split && board ? y - board.bottom - 4 : halfHeight;
  const width = Math.min(480, (halfWidth * 2 - 8) / peakScale, split ? halfHeight * 1.35 : Infinity);
  // Leave the scores readable beside the badge on a short, wide phone.
  const scoreEdge = split ? Math.max(0, ...Array.from(root.querySelectorAll('.duel-score-value'),
    score => score.getBoundingClientRect().right)) : 0;
  const copyWidth = Math.min(width, Math.max(56, 2 * (x - scoreEdge - 5) / peakScale));
  const height = Math.min(320, halfHeight * .8, 2 * clearance / peakScale);
  if (height < 54 || width < 100) return null;
  return { x, y, width, height, split, copyWidth };
}

/** Both players launch from the same confirmed answer. The paths diverge in flight. */
export function measureScoreOrigin(answer: DOMRect, bounds: DOMRect) {
  const left = Math.max(bounds.left, 0), right = Math.min(bounds.right, window.innerWidth);
  const top = Math.max(bounds.top, 0), bottom = Math.min(bounds.bottom, window.innerHeight);
  const x = answer.left + answer.width / 2, y = answer.top + answer.height / 2;
  if (!answer.width || !answer.height || x <= left || x >= right || y <= top || y >= bottom) return null;
  return { x, y, width: Math.min(470, 2 * Math.min(x - left, right - x) - 12),
    above: y - top, below: bottom - y };
}
