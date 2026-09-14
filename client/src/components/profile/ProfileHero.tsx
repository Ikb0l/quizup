import { useId, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useProfileImage } from '../../hooks/useProfileImage';
import type { RankTierInfo } from '../../shared/types/game';
import type { DetailedProfile } from '../../stores/profileStore';
import { ProgressionPortrait } from '../progression/ProgressionUI';
import { progressionCoverSource, handleProgressionCoverError } from '../progression/assets';
import { safeCoverId } from '../progression/presentation';
import { FollowCounts } from '../social/FollowCounts';
import { countryName } from './countries';
import '../../styles/profile-hero.css';

interface ProfileHeroProps {
  userId: string;
  name: string;
  avatar?: string;
  frameId?: string | null;
  earnedCoverId?: string | null;
  customCoverUrl?: string;
  identity?: ReactNode;
  rank?: RankTierInfo | null;
  mmr?: number;
  handle?: string | null;
  countryCode?: string | null;
  bio?: string;
  actions: ReactNode;
  stats?: DetailedProfile['globalStats'];
}

function RankEmblem({ color }: { color: string }) {
  const gradient = useId();
  return <svg className="profile-hero__rank-emblem" width="35" height="40" viewBox="0 0 40 44" fill="none" aria-hidden="true">
    <defs><linearGradient id={gradient} x1="7" y1="2" x2="30" y2="42" gradientUnits="userSpaceOnUse"><stop stopColor="#fff9e9"/><stop offset=".43" stopColor={color}/><stop offset="1" stopColor="#7c6149"/></linearGradient></defs>
    <path d="m20 2 14 5v14c0 9-8 16-14 20C14 37 6 30 6 21V7l14-5Z" fill={'url(#' + gradient + ')'} stroke="#fffefa" strokeWidth="1.5"/>
    <path d="m20 6 10 4v11c0 7-6 13-10 16-4-3-10-9-10-16V10l10-4Z" fill="#fffaf0" fillOpacity=".45" stroke="#715e43" strokeOpacity=".28"/>
    <path d="m14 20 6-5 6 5m-12 6 6-5 6 5" stroke="#69523b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

export function ProfileHero({ userId, name, avatar, frameId, earnedCoverId, customCoverUrl, identity, rank, mmr, handle, countryCode, bio, actions, stats }: ProfileHeroProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const earnedCover = safeCoverId(earnedCoverId);
  const { src: customCover } = useProfileImage(earnedCover ? undefined : customCoverUrl);
  const hasCover = !!earnedCover || !!customCover;
  return <section className="profile-hero" aria-labelledby={headingId}>
    <div className={'profile-hero__cover' + (!hasCover ? ' profile-hero__cover--default' : '')}>
      {earnedCover ? <img key={earnedCover} src={progressionCoverSource(earnedCover)} alt="" onError={event => handleProgressionCoverError(event, earnedCover)} /> : customCover ? <img key={customCoverUrl} src={customCover} alt="" /> : <svg className="profile-hero__cover-lines" viewBox="0 0 860 230" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M-80 207C74 58 225 70 366 166c141 96 290 58 529-128M-65 239C89 90 240 102 381 198c141 96 290 58 529-128M-95 176C59 27 210 39 351 135c141 96 290 58 529-128"/><circle cx="673" cy="66" r="44"/></svg>}
    </div>
    <div className="profile-hero__body">
      <div className="profile-hero__portrait"><ProgressionPortrait name={name} src={avatar} frameId={frameId} /></div>
      <h1 className="profile-hero__name" id={headingId}><bdi dir="auto">{name}</bdi></h1>
      {identity && <div className="profile-hero__identity">{identity}</div>}
      {mmr != null && <div className="profile-hero__rank" style={{ '--rank-color': rank?.color || '#c1a681' } as CSSProperties}>
        {rank && <RankEmblem color={rank.color} />}
        {rank && <strong>{rank.name}</strong>}
        <span className="profile-hero__rating"><b>{mmr.toLocaleString(i18n.language)}</b><span>MMR</span></span>
      </div>}
      {(handle || countryCode) && <div className="profile-hero__metadata">
        {handle && <span className="profile-hero__handle"><bdi dir="auto">@{handle}</bdi></span>}
        {countryCode && <span className="profile-hero__country"><svg width="13" height="15" viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M14 7c0 4-6 9-6 9S2 11 2 7a6 6 0 1 1 12 0Z"/><circle cx="8" cy="7" r="2"/></svg>{countryName(countryCode, i18n.language)}</span>}
      </div>}
      {bio && <p className="profile-hero__bio"><bdi dir="auto">{bio}</bdi></p>}
      <div className="profile-hero__actions">{actions}</div>
      <div className="profile-hero__follows"><FollowCounts userId={userId} name={name} /></div>
      {stats && <dl className="profile-hero__stats">
        <div><dt>{t('discovery.matches')}</dt><dd>{stats.gamesPlayed.toLocaleString(i18n.language)}</dd></div>
        <div><dt>{t('discovery.wins')}</dt><dd>{stats.wins.toLocaleString(i18n.language)}</dd></div>
        <div><dt>{t('social.winRate')}</dt><dd>{stats.gamesPlayed ? Math.round(stats.wins / stats.gamesPlayed * 100).toLocaleString(i18n.language) + '%' : '—'}</dd></div>
      </dl>}
    </div>
  </section>;
}
