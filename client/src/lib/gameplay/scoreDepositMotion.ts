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

/** Base points lead; the blue speed bonus and golden streak bonus chase the same counter. */
export function animateScoreFlight(group: Element, start: { x: number; y: number }, delta: { x: number; y: number },
  finalLanding: number, own: boolean, play: ReturnType<typeof createRevealMotion>['play']): ScoreDeposit[] {
  const packets = [...group.querySelectorAll<HTMLElement>('[data-packet-points]')];
  const schedule = scoreFlightTiming(packets.length, finalLanding);
  return packets.map((packet, packetIndex) => {
    const { startsAt, landingMs, flightMs } = schedule[packetIndex];
    const startOffsetX = packets.length > 1 ? (packetIndex - (packets.length - 1) / 2) * (own ? 44 : 24) : 0;
    const startOffsetY = packetIndex * 20;
    const dx = delta.x - startOffsetX, dy = delta.y - startOffsetY;
    packet.querySelectorAll<HTMLElement>('.duel-score-flight').forEach((particle, index) => {
      particle.style.left = `${start.x + startOffsetX}px`;
      particle.style.top = `${start.y + startOffsetY}px`;
      const trailDelay = index * Math.min(18, flightMs * .025);
      const arc = (own ? -1 : 1) * (44 + packetIndex * 14);
      play(particle, [
        { opacity: 0, transform: 'translate(-50%, -50%) scale(.45)' },
        { opacity: 1, transform: 'translate(-50%, -65%) scale(1.12)', offset: .12 },
        { opacity: 1, transform: 'translate(-50%, -70%) scale(1)', offset: .32, easing: 'cubic-bezier(.55,0,.8,.45)' },
        { opacity: 1, transform: `translate(calc(-50% + ${dx * .35 + arc}px), calc(-50% + ${dy * .4}px)) scale(.86) rotate(${own ? -8 : 8}deg)`, offset: .65, easing: 'cubic-bezier(.15,.5,.35,1)' },
        { opacity: 1, transform: `translate(calc(-50% + ${dx * .88}px), calc(-50% + ${dy * .9}px)) scale(.54)`, offset: .9 },
        { opacity: 0, transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.28)`, offset: 1 },
      ], flightMs - trailDelay, startsAt + trailDelay);
    });
    return { points: Number(packet.dataset.packetPoints), landingMs };
  });
}
