import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { SeasonCosmeticArtwork } from '../seasons/SeasonCosmeticArtwork';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useProfileImage } from '../../hooks/useProfileImage';
import type { RankTierInfo } from '../../shared/types/game';
import type { DetailedProfile } from '../../stores/profileStore';
import type { LevelProgress } from '../../shared/types/progression';
import { ProgressionPortrait } from '../progression/ProgressionUI';
import { progressionCoverSrcSet, progressionCoverSource, handleProgressionCoverError } from '../progression/assets';
import { useRewardRenderer } from '../../hooks/useRewardRenderer';
import { FollowCounts } from '../social/FollowCounts';
import { RankEmblem } from '../competition/CompetitionUI';
import { countryName } from './countries';
import { ProfileLevelMeter } from './ProfileLevelMeter';
import '../../styles/profile-hero.css';

interface ProfileHeroProps {
  userId: string;
  name: string;
  avatar?: string;
  frameId?: string | null;
  earnedCoverId?: string | null;
  customCoverUrl?: string;
  identity?: ReactNode;
  progress?: LevelProgress;
  awards?: ReactNode;
  rank?: RankTierInfo | null;
  mmr?: number;
  handle?: string | null;
  countryCode?: string | null;
  bio?: string;
  actions: ReactNode;
  stats?: DetailedProfile['globalStats'];
  preview?: boolean;
  coverSelectionPending?: boolean;
}

export function ProfileHero({ userId, name, avatar, frameId, earnedCoverId, customCoverUrl, identity, progress, awards, rank, mmr, handle, countryCode, bio, actions, stats, preview = false, coverSelectionPending = false }: ProfileHeroProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const earnedCover = useRewardRenderer(earnedCoverId, 'cover');
  const [failedCover, setFailedCover] = useState<string>();
  const custom = useProfileImage(earnedCover ? undefined : customCoverUrl);
  const customPending = !earnedCover && !!customCoverUrl && (custom.status === 'idle' || custom.status === 'loading');
  const pending = !earnedCover && (coverSelectionPending || customPending);
  const fallback = '/art/library-cover.webp';
  const requested = earnedCover ? progressionCoverSource(earnedCover) : custom.status === 'ready' && custom.src !== failedCover ? custom.src : undefined;
  const coverSource = requested || (pending ? undefined : fallback);
  return <section className="profile-hero" data-cover-state={pending ? 'loading' : requested ? 'ready' : 'fallback'} aria-labelledby={headingId}>
    <div className="profile-hero__scene">
      <div className="profile-hero__cover">
        {seasonCosmeticById(earnedCover) ? <SeasonCosmeticArtwork key={earnedCover} id={earnedCover!} motion="reveal" originalCover loading="eager" /> : coverSource && <img srcSet={progressionCoverSrcSet(earnedCover)} sizes="(max-width: 700px) 100vw, 900px" decoding="async" src={coverSource} alt="" onError={event => {
          if (earnedCover) handleProgressionCoverError(event, earnedCover);
          else if (coverSource !== fallback) setFailedCover(coverSource);
          else event.currentTarget.hidden = true;
        }} />}
      </div>
      <div className="profile-hero__body">
      <div className="profile-hero__portrait"><ProgressionPortrait hero name={name} src={avatar} frameId={frameId} /></div>
      <h1 className="profile-hero__name" id={headingId}><bdi dir="auto">{name}</bdi></h1>
      {identity && <div className="profile-hero__identity">{identity}</div>}
      {progress && <ProfileLevelMeter key={userId} progress={progress} animate={!preview} />}
      {(handle || countryCode) && <div className="profile-hero__metadata">
        {countryCode && <span className="profile-hero__country"><svg width="13" height="15" viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M14 7c0 4-6 9-6 9S2 11 2 7a6 6 0 1 1 12 0Z"/><circle cx="8" cy="7" r="2"/></svg>{countryName(countryCode, i18n.language)}</span>}
        {handle && <span className="profile-hero__handle"><bdi dir="auto">@{handle}</bdi></span>}
      </div>}
      {bio && <p className="profile-hero__bio"><bdi dir="auto">{bio}</bdi></p>}
      {mmr != null && <div className="profile-hero__rank"><RankEmblem tier={rank} motion="quiet" />{rank && <span>{rank.name}<span aria-hidden="true"> · </span></span>}<span className="profile-hero__rating">{mmr.toLocaleString(i18n.language)} MMR</span></div>}
      {awards}
      <div className="profile-hero__actions">{actions}</div>
      </div>
    </div>
    {!preview && <div className="profile-hero__stats">
      <dl className="profile-hero__games"><dt>{t('discovery.globalMatches')}</dt><dd>{stats ? stats.gamesPlayed.toLocaleString(i18n.language) : '—'}</dd></dl>
      <FollowCounts userId={userId} name={name} />
    </div>}
  </section>;
}
