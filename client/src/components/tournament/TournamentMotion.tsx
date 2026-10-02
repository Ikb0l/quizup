import { useEffect, useRef } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import type { TournamentMoment } from './tournamentMoments';
import '../../styles/tournament-motion.css';

/** Keeps the existing icon footprint; the star and handles give the cup its own character. */
export function TournamentCup({ size = 28, champion = false }: { size?: number; champion?: boolean }) {
  return <svg className="tournament-cup" width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 5h14v8a7 7 0 0 1-14 0V5ZM9 8H5v4a5 5 0 0 0 5 5m13-9h4v4a5 5 0 0 1-5 5M16 20v5m-5 3h10m-8-3h6" />
    <path className="tournament-cup__star" d="m16 8 1.25 2.75 3 .4-2.15 2.1.5 3-2.6-1.45-2.6 1.45.5-3-2.15-2.1 3-.4Z" fill="currentColor" stroke="none" />
    {champion && <g className="tournament-cup__laurel" strokeWidth="1.2"><path d="M8 27c-4-3-6-7-5-12m21 12c4-3 6-7 5-12M5 23l-3-1m4-1-1-3m22 5 3-1m-4-1 1-3" /></g>}
  </svg>;
}

/** A thin completion line inside the existing round selector. */
export function TournamentRoundLine({ fraction }: { fraction: number }) {
  const progress = Math.max(0, Math.min(1, fraction));
  const ref = useRef<SVGPathElement>(null);
  const previous = useRef(progress);
  const motion = useMotionEnabled();
  useEffect(() => {
    const before = previous.current;
    previous.current = progress;
    if (!motion || before === progress || !ref.current) return;
    const animation = ref.current.animate([{ strokeDashoffset: 1 - before }, { strokeDashoffset: 1 - progress }], { duration: 650, easing: 'ease-in-out' });
    return () => animation.cancel();
  }, [progress, motion]);
  return <svg className="tournament-round-line" viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true"><path d="M0 1H100" /><path ref={ref} className="tournament-round-line__value" d="M0 1H100" pathLength="1" style={{ strokeDashoffset: 1 - progress }} /></svg>;
}

export function TournamentReadyRing({ ready }: { ready: boolean }) {
  const ref = useRef<SVGCircleElement>(null);
  const previous = useRef(ready);
  const motion = useMotionEnabled();
  useEffect(() => {
    const changed = previous.current !== ready;
    previous.current = ready;
    if (!motion || !ready || !changed || !ref.current) return;
    const animation = ref.current.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 550, easing: 'cubic-bezier(.2,.7,.2,1)' });
    return () => animation.cancel();
  }, [ready, motion]);
  return <svg className="tournament-ready-ring" viewBox="0 0 120 120" fill="none" aria-hidden="true"><circle ref={ref} cx="60" cy="60" r="57" pathLength="1" style={{ strokeDashoffset: ready ? 0 : 1 }} /></svg>;
}

// The store retains the same event object while its caption is visible. Remember
// playback across page remounts without keeping expired events in memory.
const playedMoments = new WeakSet<TournamentMoment>();

/** Brief SVG ink strokes, contained within the existing action row and never blocking input. */
export function TournamentMomentEffect({ moment }: { moment: TournamentMoment }) {
  const { kind } = moment;
  const ref = useRef<SVGSVGElement>(null);
  const motion = useMotionEnabled();
  useEffect(() => {
    const svg = ref.current;
    if (!motion || !svg || playedMoments.has(moment)) return;
    const animations: Animation[] = [];
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting) || playedMoments.has(moment)) return;
      playedMoments.add(moment);
      observer.disconnect();
      svg.querySelectorAll('.tournament-moment-stroke').forEach((node, index) => animations.push(node.animate([
        { strokeDashoffset: 1, opacity: 0 }, { opacity: .8, offset: .15 }, { strokeDashoffset: 0, opacity: .8, offset: .6 }, { strokeDashoffset: 0, opacity: 0 },
      ], { duration: moment.kind === 'champion' ? 1800 : 1150, delay: index * 70, easing: 'ease-out', fill: 'backwards' })));
      svg.querySelectorAll('.tournament-moment-spark').forEach((node, index) => animations.push(node.animate([
        { opacity: 0, transform: 'translateY(5px) scale(.6)' }, { opacity: .8, transform: 'translateY(-2px) scale(1)', offset: .35 }, { opacity: 0, transform: 'translateY(-12px) scale(.65)' },
      ], { duration: 1400, delay: 200 + index * 65, easing: 'ease-out' })));
    }, { threshold: .3 });
    observer.observe(svg);
    return () => { observer.disconnect(); animations.forEach(animation => animation.cancel()); };
  }, [moment, motion]);
  return <svg ref={ref} className={'tournament-moment-effect tournament-moment-effect--' + kind} viewBox="0 0 80 80" aria-hidden="true">
    {kind === 'champion' ? <>
      <path className="tournament-moment-stroke" pathLength="1" d="M31 64C7 54 5 23 23 12M38 64c24-10 26-41 8-52M15 44l-7-6m9-9-4-9m42 24 7-6m-9-9 4-9" />
      {[['70','20'],['64','67'],['34','7'],['10','63']].map(([x,y]) => <path key={x} className="tournament-moment-spark" d={`M${Number(x)-3} ${y}h6M${x} ${Number(y)-3}v6`} />)}
    </> : kind === 'registered' ? <path className="tournament-moment-stroke" pathLength="1" d="M10 45 27 60 54 24" /> : <>
      <path className="tournament-moment-stroke" pathLength="1" d={kind === 'comeback' ? 'M15 25c9 0 9 26 25 26h22l-7-7m7 7-7 7' : 'M16 53h9c11 0 11-25 24-25h14l-8-7m8 7-8 7'} />
      <path className="tournament-moment-spark" d="M66 12v6m-3-3h6" />
    </>}
  </svg>;
}
