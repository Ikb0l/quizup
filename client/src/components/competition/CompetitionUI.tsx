import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PlayerPortrait } from '../social/SocialUI';
import { ChevronRightIcon, CrownIcon } from '../ui/Icons';
import { RankArtwork } from './RankArtwork';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import type { RankTierInfo } from '../../shared/types/game';

export interface Standing {
  id: string;
  rank: number;
  name: string;
  avatar?: string | null;
  score: number;
  detail?: string;
  tierKey?: string;
}

export function RankEmblem({ tier }: { tier?: RankTierInfo | null }) {
  const [failed, setFailed] = useState<string>();
  return (
    <span className="rank-emblem" data-tier={tier?.tierKey} aria-hidden="true">
      {tier?.iconUrl && failed !== tier.iconUrl ? (
        <img src={tier.iconUrl} alt="" onError={() => setFailed(tier.iconUrl)} />
      ) : (
        <RankArtwork tier={tier?.tierKey} />
      )}
    </span>
  );
}

export function StandingRow({
  entry,
  self,
  onOpen,
}: {
  entry: Standing;
  self?: boolean;
  onOpen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <button
      data-rank={entry.rank}
      className={'standing-row' + (self ? ' standing-row--self' : '')}
      onClick={() => onOpen(entry.id)}
    >
      <span className="standing-row__rank">{entry.rank > 0 ? entry.rank : '—'}</span>
      <PlayerPortrait name={entry.name} src={entry.avatar || undefined} />
      <span className="standing-row__identity">
        <strong>
          {entry.name}
          {self && <small className="competition-you">{t('competition.you')}</small>}
        </strong>
        {entry.detail && (
          <small className="standing-row__tier">
            {entry.tierKey && <RankArtwork tier={entry.tierKey} />}
            {entry.detail}
          </small>
        )}
      </span>
      <span className="standing-row__score">
        <strong>{entry.score.toLocaleString(i18n.language)}</strong>
        <small>MMR</small>
      </span>
      <ChevronRightIcon size={16} />
    </button>
  );
}

export function Podium({
  entries,
  userId,
  onOpen,
}: {
  entries: Standing[];
  userId?: string;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  // Render only actual entries. Equal server ranks stay equal; vacant places are not invented.
  return (
    <div
      className="competition-podium"
      data-count={Math.min(entries.length, 3)}
      aria-label={t('competition.leadingPlayers')}
    >
      {entries.slice(0, 3).map((entry, index) => (
        <button
          key={entry.id}
          className={'competition-podium__player competition-podium__player--' + index}
          onClick={() => onOpen(entry.id)}
        >
          <span className="competition-podium__portrait">
            {index === 0 && <CrownIcon size={25} className="competition-podium__crown" />}
            <PlayerPortrait name={entry.name} src={entry.avatar || undefined} />
            <span className="competition-podium__place">{entry.rank}</span>
          </span>
          <strong>{entry.name}</strong>
          <span className="competition-podium__rating">
            <AnimatedNumber value={entry.score} /> <small>MMR</small>
          </span>
          <span className="competition-podium__identity-mark">
            {entry.id === userId ? (
              <small className="competition-you">{t('competition.you')}</small>
            ) : (
              entry.detail
            )}
          </span>
          <span className="competition-podium__step" aria-hidden="true">
            <span>{String(entry.rank).padStart(2, '0')}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
