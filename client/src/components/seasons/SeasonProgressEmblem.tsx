import { useId } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** A season motif, separate from the rank and honors a player has earned. */
export function SeasonProgressEmblem({ progress }: { progress: number }) {
  const id = useId();
  const motion = useMotionEnabled();
  const amount = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) * 100 : 0;

  return <svg className="season-progress-emblem" data-motion={motion} viewBox="0 0 128 128" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id={id + '-glow'}><stop stopColor="#f8e4b8" stopOpacity=".65" /><stop offset="1" stopColor="#fff4dc" stopOpacity="0" /></radialGradient>
      <linearGradient id={id + '-cover'} x1="35" y1="47" x2="93" y2="93" gradientUnits="userSpaceOnUse"><stop stopColor="#ed5367" /><stop offset="1" stopColor="#ad223c" /></linearGradient>
      <linearGradient id={id + '-gold'} x1="18" y1="18" x2="110" y2="110" gradientUnits="userSpaceOnUse"><stop stopColor="#dfb65f" /><stop offset=".5" stopColor="#f2d69a" /><stop offset="1" stopColor="#b78432" /></linearGradient>
    </defs>
    <circle cx="64" cy="64" r="61" fill={'url(#' + id + '-glow)'} />
    <circle cx="64" cy="64" r="48" stroke="#eae1d2" strokeWidth="2" />
    <circle className="season-progress-emblem__progress" cx="64" cy="64" r="48" pathLength="100" stroke={'url(#' + id + '-gold)'} strokeWidth="3" strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 - amount} opacity={amount > 0 ? 1 : 0} transform="rotate(-90 64 64)" />
    <g className="season-progress-emblem__orbit">
      <path d="M38 21a50 50 0 0 1 46-2M106 90a50 50 0 0 1-28 22" stroke={'url(#' + id + '-gold)'} strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="64" cy="16" r="4" fill="#d92d48" stroke="white" strokeWidth="2" />
      <circle cx="112" cy="64" r="3" fill="#d8b16a" stroke="white" strokeWidth="2" />
      <circle cx="64" cy="112" r="3" fill="#d8b16a" stroke="white" strokeWidth="2" />
      <circle cx="16" cy="64" r="3" fill="#d8b16a" stroke="white" strokeWidth="2" />
    </g>
    <g className="season-progress-emblem__book" strokeLinejoin="round">
      <path d="M32 49c12-3 22 0 32 6 10-6 20-9 32-6v39c-12-3-22 0-32 6-10-6-20-9-32-6z" fill={'url(#' + id + '-cover)'} />
      <path d="M37 44c10-1 19 2 27 8 8-6 17-9 27-8v36c-10-1-19 2-27 8-8-6-17-9-27-8z" fill="#fffaf0" stroke="#e1c68e" strokeWidth="1.5" />
      <path d="M64 52v36c-7-5-16-9-25-8V46c10 0 17 3 25 6Z" fill="#f7ecd4" />
      <path d="M64 52v36" stroke="#cca45b" strokeWidth="1.5" />
      <path d="M44 55c4 0 9 2 13 4m-13 4c4 0 9 2 13 4m-13 4c4 0 9 2 13 4m14-16c4-2 9-4 13-4m-13 12c4-2 9-4 13-4m-13 12c4-2 9-4 13-4" stroke="#b89557" strokeWidth="1.5" strokeLinecap="round" opacity=".65" />
      <path d="M76 44v17l4-3 4 1V42" fill="#d72d49" />
      <path d="M59 91l5 3 5-3" stroke="#f4dba1" strokeWidth="2" strokeLinecap="round" />
    </g>
    <path className="season-progress-emblem__spark" d="m100 29 2.5 6.5 6.5 2.5-6.5 2.5L100 47l-2.5-6.5L91 38l6.5-2.5Z" fill={'url(#' + id + '-gold)'} />
    <path className="season-progress-emblem__spark season-progress-emblem__spark--small" d="m25 86 1.5 4.5L31 92l-4.5 1.5L25 98l-1.5-4.5L19 92l4.5-1.5Z" fill="#db5065" />
  </svg>;
}
