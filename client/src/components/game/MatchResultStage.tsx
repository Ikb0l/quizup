import type { ComponentProps, ReactNode } from 'react';
import { MatchMedallion } from './MatchMedallion';
import { PlayerIdentity } from './MatchUI';
import { BoltIcon } from '../ui/Icons';

/** Shared result presentation; each game mode supplies its authoritative facts. */
export function MatchResultStage({ title, headingExtra, notices, left, right, summary }: {
  title: string; headingExtra?: ReactNode; notices?: ReactNode;
  left: ComponentProps<typeof PlayerIdentity>; right?: ComponentProps<typeof PlayerIdentity>;
  summary?: ReactNode;
}) {
  return <div className="duel-result-stage">
    <div className={'duel-result-heading' + (title.length > 9 ? ' duel-result-heading--long' : '')}>
      <span className="match-result-medallion" aria-hidden="true"><MatchMedallion /></span>
      <h1>{title}</h1>{headingExtra}
    </div>
    {notices}
    <div className={'duel-result-players' + (!right ? ' duel-result-players--solo' : '')}>
      <PlayerIdentity {...left} />
      {right && <><span className="duel-versus__divider" aria-hidden="true"><BoltIcon size={30} /></span><PlayerIdentity {...right} tone="opponent" /></>}
    </div>
    {summary && <p className="duel-result-summary">{summary}</p>}
  </div>;
}
