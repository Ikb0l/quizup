let artworkWarmed = false;
export function warmMatchArtwork() {
  if (artworkWarmed) return;
  artworkWarmed = true;
  for (const name of ['streak-flame.svg', 'impact-flare.svg', 'leader-fire.webp']) {
    const artwork = new Image();
    artwork.decoding = 'async';
    artwork.src = `/art/effects/${name}`;
    // Preparation is optional and never gates a question or its answer controls.
    void artwork.decode().catch(() => {});
  }
}

/** All reveal motion is decorative and bounded by the server's reveal budget. */
export function createRevealMotion(budget: number) {
  const animations: Animation[] = [];
  const play = (node: Element | null | undefined, frames: Keyframe[], duration: number, delay = 0) => {
    const remaining = budget - delay;
    if (!node || remaining <= 0 || duration <= 0) return;
    animations.push(node.animate(frames.map(frame => ({ easing: 'cubic-bezier(.16,1,.3,1)', ...frame })), {
      duration: Math.min(duration, remaining), delay,
      // Offsets describe actual beats; ease each segment, not the entire clock.
      easing: 'linear',
    }));
  };
  const burst = (container: Element | null, radius: number, duration: number, delay = 0) => {
    const rays = container?.querySelectorAll<HTMLElement>('[data-ray]');
    rays?.forEach((ray, index) => {
      const angle = (360 / rays.length) * index - 100;
      const reach = radius * (index % 2 ? .72 : 1);
      play(ray, [
        { opacity: 0, transform: `rotate(${angle}deg) translateX(5px) scaleX(.3)` },
        { opacity: 1, transform: `rotate(${angle}deg) translateX(${reach * .35}px) scaleX(1)`, offset: .15 },
        { opacity: .85, transform: `rotate(${angle}deg) translateX(${reach * .8}px) scaleX(.65)`, offset: .5 },
        { opacity: 0, transform: `rotate(${angle}deg) translateX(${reach}px) scaleX(.1)` },
      ], duration, delay);
    });
  };
  return { play, burst, cancel: () => animations.forEach(animation => animation.cancel()) };
}
