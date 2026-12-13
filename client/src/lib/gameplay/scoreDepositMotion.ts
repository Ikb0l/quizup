import type { createRevealMotion } from './revealMotion';

export type ScoreDeposit = { points: number; landingMs: number };
/** The presentation counts each arriving packet; the authoritative total is already in the store. */
export function animateScoreDeposit(node: HTMLElement, before: number, total: number, deposits: ScoreDeposit[], settleMs: number) {
  let frame = 0;
  const started = performance.now();
  node.textContent = String(before);
  const update = (now: number) => {
    let shown = before;
    for (const deposit of deposits) {
      const progress = Math.max(0, Math.min(1, (now - started - deposit.landingMs) / settleMs));
      shown += deposit.points * (1 - Math.pow(1 - progress, 3));
    }
    const done = now - started >= Math.max(0, ...deposits.map(deposit => deposit.landingMs)) + settleMs;
    node.textContent = String(done ? total : Math.min(total, Math.round(shown)));
    if (!done) frame = requestAnimationFrame(update);
  };
  frame = requestAnimationFrame(update);
  return () => { cancelAnimationFrame(frame); node.textContent = String(total); };
}

export function scoreFlightTiming(count: number, finalLanding: number) {
  const stagger = Math.min(180, finalLanding * .17);
  const flightMs = finalLanding - Math.max(0, count - 1) * stagger;
  return Array.from({ length: count }, (_, index) => ({ startsAt: index * stagger, landingMs: index * stagger + flightMs, flightMs }));
}

type Point = { x: number; y: number };
type Play = ReturnType<typeof createRevealMotion>['play'];

type Branch = 'left' | 'right' | 'up' | 'down';

/** Fly along a shared path per player. Opposite arcs part at the answer
 * center, then converge on each player's actual score, even in landscape. */
export function animateScoreFlight(group: Element, start: Point, delta: Point, finalLanding: number,
  play: Play, room: { width: number; above: number; below: number }, branch?: Branch): ScoreDeposit[] {
  const packets = [...group.querySelectorAll<HTMLElement>('[data-packet-points]')];
  const schedule = scoreFlightTiming(packets.length, finalLanding);
  if (!schedule.length) return [];
  const { x, y } = delta;
  const vertical = branch ? branch === 'left' || branch === 'right' : Math.abs(y) > Math.abs(x) * .42;
  const direction = branch === 'left' || branch === 'up' || (!branch && !vertical) ? -1 : 1;
  const distance = vertical ? Math.abs(y) : Math.abs(x);
  const gap = schedule.length > 1 ? schedule[1].startsAt / schedule[0].flightMs : 1;
  const width = Math.max(1, room.width);
  const roomAcross = vertical ? width / 2 : direction < 0 ? room.above : room.below;
  const bend = branch ? (vertical ? Math.min(110, roomAcross * .58) : Math.min(74, roomAcross * .72))
    : Math.min(vertical ? 40 : 24, width * .1, roomAcross * .55);
  const size = Math.min(56, width / 3.2, distance * gap * (vertical ? .85 : .34),
    branch ? bend * (vertical ? .52 : .86) : Infinity);
  const position = (t: number) => {
    // A quick outward sweep clears the next bonus without moving its origin.
    const fan = 1 - (1 - Math.min(1, t / .18)) ** 2;
    // In landscape both targets are to the left. Keep the high and low
    // paths apart until the longer one has cleared the nearer counter.
    const close = branch && !vertical ? 1 - t ** 3 : 1 - t;
    const arc = direction * bend * close * (branch ? fan : 4 * t);
    // From the first or last row, one branch must cross the score line.
    // Give it an early lift so it passes above/below the other score.
    const lift = branch && !vertical && y * direction > 0 ? y * t * (1 - t) : 0;
    return { dx: x * t + (vertical ? arc : 0), dy: y * t + (vertical ? 0 : arc + lift) };
  };
  const at = (t: number, scale: number, opacity: number): Keyframe => {
    const { dx, dy } = position(t);
    return { offset: t, opacity, easing: 'linear',
      transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${scale})` };
  };
  const path = [at(0, 0, 0), at(.04, branch ? .34 : .8, .95), at(.09, branch ? .76 : 1.04, 1),
    at(.16, 1.04, 1), at(.26, 1, 1), at(.42, .91, 1), at(.6, .8, 1), at(.76, .62, 1),
    at(.87, .47, .97), at(.96, .28, .76), at(1, .08, 0)];
  group.setAttribute('data-score-chase', '');
  return packets.map((packet, index) => {
    const { startsAt, flightMs, landingMs } = schedule[index];
    packet.style.setProperty('--packet-max', `${size}px`);
    packet.querySelectorAll<HTMLElement>('.duel-score-flight').forEach((node, i) => {
      node.style.left = `${start.x}px`;
      node.style.top = `${start.y}px`;
      // The tail narrows and catches the label exactly at impact.
      const lag = i * Math.min(23, flightMs * .035);
      play(node, path, flightMs - lag, startsAt + lag);
    });
    return { points: Number(packet.dataset.packetPoints), landingMs };
  });
}
