import { useId, type CSSProperties } from 'react';
import { validScoreBreakdown, type FeedbackProfile, type ScoreBreakdown } from '../../lib/gameplay/matchFeedback';
import type { FeedbackEvent } from '../../lib/gameplay/feedbackEvents';
import '../../styles/match-feedback.css';
import leaderFireUrl from '../../../public/art/effects/leader-fire.webp?url';

export type FeedbackText = (key: string, values?: { count?: number; target?: number; time?: string }) => string;
function feedbackSeconds(timeMs: number) { return (timeMs / 1000).toFixed(1); }

/** Layered SVG fire: a soft outer bloom, orange body and hot ivory core. */
export function FeedbackFlame({ className = '', animated = false }: { className?: string; animated?: boolean }) {
  const id = useId().replace(/:/g, '');
  const outer = 'M62 8c17 35-16 40-1 66 9-8 14-21 12-35 21 23 40 48 31 77-5 21-22 37-44 37-25 0-43-16-45-38-2-20 8-34 19-48-2 18 2 25 9 29C35 64 72 52 62 8Z';
  const flicker = 'M69 3c-10 31 3 49-8 71 12-5 15-19 16-29 13 20 40 48 27 71-5 21-22 37-44 37-25 0-43-16-45-38-2-20 2-30 13-40 3 15 9 16 15 21C49 66 57 35 69 3Z';
  return <svg className={'feedback-flame ' + className} viewBox="0 0 120 160" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={id + 'body'} x1="60" y1="12" x2="60" y2="153" gradientUnits="userSpaceOnUse">
        <stop stopColor="#ff4c18" /><stop offset=".46" stopColor="#ff861b" /><stop offset=".82" stopColor="#ffc746" /><stop offset="1" stopColor="#fff3b0" />
      </linearGradient>
      <linearGradient id={id + 'core'} x1="61" y1="57" x2="61" y2="151" gradientUnits="userSpaceOnUse">
        <stop stopColor="#ffad28" /><stop offset=".65" stopColor="#ffe58b" /><stop offset="1" stopColor="#fffbe3" />
      </linearGradient>
      <radialGradient id={id + 'halo'}><stop stopColor="#ffb52f" stopOpacity=".7" /><stop offset=".5" stopColor="#ff6415" stopOpacity=".3" /><stop offset="1" stopColor="#ff3a00" stopOpacity="0" /></radialGradient>
      <filter id={id + 'bloom'} x="-40%" y="-30%" width="180%" height="170%"><feGaussianBlur stdDeviation="5" /></filter>
    </defs>
    <ellipse cx="60" cy="107" rx="59" ry="52" fill={'url(#' + id + 'halo)'} />
    <path className="feedback-flame__bloom" d="M62 8c17 35-16 40-1 66 9-8 14-21 12-35 21 23 40 48 31 77-5 21-22 37-44 37-25 0-43-16-45-38-2-20 8-34 19-48-2 18 2 25 9 29C35 64 72 52 62 8Z" fill="#ff7718" filter={'url(#' + id + 'bloom)'} />
    <g className="feedback-flame__body">
      <path d={outer} fill={'url(#' + id + 'body)'}>{animated && <animate attributeName="d" values={`${outer};${flicker};${outer}`} dur=".82s" repeatCount="indefinite" />}</path>
      <path d="M29 123c-9-17 0-28 2-37 1 18 13 19 12 36m48-3c7-15 3-29-1-38-1 11-8 17-10 24" stroke="#ffdf65" strokeWidth="2" strokeLinecap="round" opacity=".7" />
    </g>
    <path className="feedback-flame__core" d="M65 58c9 24-10 32-6 47 6-5 10-10 12-17 15 17 18 28 12 43-4 12-14 19-24 19-17 0-28-11-27-25 1-12 7-19 14-28-1 12 1 15 5 18-5-22 20-33 14-57Z" fill={'url(#' + id + 'core)'} />
    <path className="feedback-flame__heart" d="M62 110c5 11-3 14 2 20l5-8c7 11 5 23-6 26-10 2-17-4-16-12 1-10 13-13 15-26Z" fill="#fffbe0" />
  </svg>;
}

/** The original textured flame ring, composited in SVG with independent rising wisps. */
export function VictoryFire({ tier, profile, motion }: { tier: number; profile: FeedbackProfile; motion: boolean }) {
  const id = useId().replace(/:/g, '');
  if (!profile.portraitFire || tier < 1 || profile.intensity === 'off') return null;
  const particles = profile.embers && motion ? profile.intensity === 'strong' ? 9 : 5 : 0;
  return <i className="feedback-fire" data-tier={tier} data-intensity={profile.intensity} data-motion={motion ? 'on' : 'off'} aria-hidden="true">
    <svg className="feedback-fire__crown" viewBox="0 0 384 384" fill="none">
      <defs><linearGradient id={id + 'rise'} x2="0" y2="1"><stop stopColor="white" /><stop offset=".6" stopColor="white" stopOpacity="0" /></linearGradient>
        <mask id={id + 'wisps'}><rect width="384" height="384" fill={'url(#' + id + 'rise)'} /></mask>
        {[0, 1, 2, 3, 4].map(index => <clipPath key={index} id={id + 'plume' + index}><rect x={index * 70 + 10} y="0" width="82" height="270" rx="30" /></clipPath>)}
      </defs>
      <image className="feedback-fire__texture" href={leaderFireUrl} width="384" height="384" />
      <g mask={'url(#' + id + 'wisps)'}>{[0, 1, 2, 3, 4].map(index => <g key={index} clipPath={'url(#' + id + 'plume' + index + ')'}>
        <image className="feedback-fire__wisps" href={leaderFireUrl} width="384" height="384"
          style={{ '--plume': index, transformOrigin: `${index * 70 + 51}px 245px` } as CSSProperties} />
      </g>)}</g>
    </svg>
    {Array.from({ length: particles }, (_, index) => <b key={index} style={{ '--ember': index } as CSSProperties} />)}
  </i>;
}

export function StreakBadge({ streak, tier, text }: { streak: number; tier: number; text: FeedbackText }) {
  return <span className="feedback-streak-badge" data-tier={tier} aria-label={text('inARow', { count: streak })}>
    <FeedbackFlame /><b aria-hidden="true">{streak}</b>
  </span>;
}

export function MatchFeedbackSummary({ result, profile, text, previous = false, target, streak = 0, event }: {
  result: { correct: boolean; answerIndex: number | null; timeMs: number | null; scoreGained: number; scoreBreakdown?: ScoreBreakdown; flagged?: string };
  windowMs: number; profile: FeedbackProfile; text: FeedbackText; previous?: boolean; target?: number | null; streak?: number; event?: FeedbackEvent | null;
}) {
  const validTime = result.answerIndex != null && !result.flagged && typeof result.timeMs === 'number' && Number.isFinite(result.timeMs) && result.timeMs >= 0;
  const breakdown = profile.scoreBreakdown && result.correct && validScoreBreakdown(result.scoreBreakdown, result.scoreGained) ? result.scoreBreakdown : null;
  return <div className="feedback-summary" data-correct={result.correct} data-previous={previous || undefined} role="status" aria-atomic="true">
    <span className="feedback-accessible">{previous && text('lastAnswer')}{' '}{text(result.correct ? 'correct' : result.answerIndex == null ? 'timeout' : 'wrong')}</span>
    <div className="feedback-summary__line">
      <i className="feedback-summary__correct" aria-hidden="true">{result.correct ? '✓' : result.answerIndex == null ? '—' : '×'}</i>
      {profile.answerTime && validTime && <span className="feedback-summary__time">{text('seconds', { time: feedbackSeconds(result.timeMs!) })}</span>}
      <strong className="feedback-summary__points">{result.scoreGained > 0 ? '+' : ''}{result.scoreGained}</strong>
    </div>
    {breakdown && <span className="feedback-summary__breakdown feedback-accessible">{breakdown.base} {text('base')}, +{breakdown.speed} {text('speed')}, +{breakdown.streak} {text('streak')}</span>}
    {event && <span className="feedback-accessible">{event.kind === 'streak' ? text('inARow', { count: event.count }) : text(event.kind, { count: event.count })}</span>}
    {profile.streakBadge && profile.nextMilestone && target != null && target > streak && <span className="feedback-accessible">{text('nextTarget', { target })}</span>}
  </div>;
}

export function FeedbackHeadline({ event, text, profile }: { event: FeedbackEvent; text: FeedbackText; profile: FeedbackProfile }) {
  const fire = event.kind === 'streak' || event.kind === 'longest';
  const timed = event.kind === 'fast' || event.kind === 'lightning' || event.kind === 'fastest';
  return <div className="feedback-headline" style={{ '--streak-digits': String(event.count).length } as CSSProperties} data-kind={event.kind} data-tier={event.tier} data-intensity={profile.intensity}>
    <span className="feedback-accessible">{text(event.kind === 'streak' ? 'inARow' : event.kind, { count: event.count })}</span>
    {profile.bursts && <svg className="feedback-headline__orbit" viewBox="0 0 300 300" fill="none" aria-hidden="true">
      <circle cx="150" cy="150" r="108" stroke="currentColor" strokeWidth="2" strokeDasharray="100 26 12 42" />
      <path d="M31 145a119 119 0 0 1 213-66M270 165a121 121 0 0 1-213 60" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
      <path d="m44 53 4 12 12 4-12 4-4 12-4-12-12-4 12-4Zm218 147 3 10 10 3-10 3-3 10-3-10-10-3 10-3Z" fill="#fff5c2" />
    </svg>}
    <div className="feedback-headline__copy">
      <div className="feedback-headline__crest" aria-hidden="true">
        {fire ? <FeedbackFlame animated /> : event.kind === 'lead'
          ? <svg viewBox="0 0 32 30" fill="currentColor"><path d="m3 6 7 6 6-10 6 10 7-6-3 18H6Zm3 20h20v3H6Z" /></svg>
          : <svg viewBox="0 0 26 32" fill="currentColor"><path d="M15 0 1 19h10L9 32l16-21H14Z" /></svg>}
      </div>
      {(!timed || profile.answerTime) && <strong className="feedback-headline__number">{timed ? text('seconds', { time: feedbackSeconds(event.count) }) : event.kind === 'lead' ? '+' + event.count : event.count}{fire && <em>×</em>}</strong>}
    </div>
    {profile.bursts && <><i className="feedback-headline__shockwave" /><i className="feedback-headline__shockwave feedback-headline__shockwave--second" />
      <i className="feedback-headline__rays" aria-hidden="true">{Array.from({ length: profile.intensity === 'strong' ? 14 : 10 }, (_, index) => <b key={index} style={{ '--ray': index } as CSSProperties} />)}</i></>}
  </div>;
}

export function ScoreFlight({ points, breakdown }: { points: number; breakdown?: ScoreBreakdown }) {
  const parts = validScoreBreakdown(breakdown, points)
    ? [{ kind: 'base', points: breakdown.base }, { kind: 'speed', points: breakdown.speed }, { kind: 'streak', points: breakdown.streak }].filter(part => part.points > 0)
    : [{ kind: 'base', points }];
  return <>{parts.map((part, index) => <span key={part.kind} className={'duel-score-packet duel-score-packet--' + part.kind} data-packet-points={part.points} data-packet-index={index}>
    <span className="duel-score-flight duel-score-flight--points">
      {part.kind === 'speed' && <svg viewBox="0 0 26 32" fill="currentColor"><path d="M15 0 1 19h10L9 32l16-21H14Z" /></svg>}
      {part.kind === 'streak' && <FeedbackFlame />}+{part.points}
    </span>
    {Array.from({ length: 5 }, (_, spark) => <i key={spark} className="duel-score-flight duel-score-flight--spark" />)}
  </span>)}</>;
}
