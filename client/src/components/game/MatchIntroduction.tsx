import { SeasonAdmissionLabel } from '../seasons/SeasonMatchStatus';
import { FrameArtwork } from '../progression/FrameArtwork';
import { useTranslation } from 'react-i18next';
import { useRef, type CSSProperties } from 'react';
import { useIntroHandoff } from '../../hooks/useMatchHandoff';
import { useMatchEntranceMotion, useCountdownClock, useMatchIdentity, useMatchPublicIdentityState } from '../../hooks/useMatchPresentation';
import { useMatchState } from '../../hooks/useMatchSession';
import type { PublicProgression } from '../../shared/types/progression';
import { XIcon } from '../ui/Icons';
import { MatchAvatar } from './MatchUI';
import { MatchMedallion } from './MatchMedallion';
import { MatchRatingLabel } from './MatchRatingLabel';
import { useProfileImage } from '../../hooks/useProfileImage';
import { localized, safeFrameId } from '../progression/presentation';
import { handleProgressionCoverError, progressionCoverSource } from '../progression/assets';
import '../../styles/match-sequence.css';

function IntroPlayer({ userId, name, avatar, customCover, countryCode, isBot = false, mmr, identity, identitySettled = true, lower = false }: { userId?: string; name: string; avatar?: string; customCover?: string; countryCode?: string | null; isBot?: boolean; mmr?: number; identity?: PublicProgression; identitySettled?: boolean; lower?: boolean }) {
  const { t, i18n } = useTranslation();
  const coverId = identity?.cover?.id;
  const preview = progressionCoverSource(coverId);
  const cover = useProfileImage(identitySettled ? progressionCoverSource(coverId, true) || customCover : undefined);
  const coverSource = cover.src || cover.candidateSrc;
  const frame = safeFrameId(identity?.frame?.id);
  const country = countryCode && /^[A-Z]{2}$/.test(countryCode) ? new Intl.DisplayNames([i18n.language.startsWith('uz') ? 'uz' : 'en'], { type: 'region' }).of(countryCode) : undefined;
  return <section className={'match-sequence-player' + (lower ? ' match-sequence-player--lower' : '')} aria-label={name} data-intro-player={userId} data-cover-state={identitySettled ? cover.status : 'selection-pending'}>
    {coverSource && <img className="match-sequence-player__cover" src={coverSource} decoding="async" style={preview && preview !== coverSource ? { backgroundImage: `url("${preview}")` } : undefined} alt="" onError={event => handleProgressionCoverError(event, coverId)} />}
    <div className="match-sequence-player__identity">
      <span className="match-sequence-player__face"><span className={'match-sequence-player__portrait' + (frame ? ' progression-portrait progression-portrait--ornate' : '')}>{frame ? <><span className="progression-portrait__aperture"><MatchAvatar name={name} src={avatar} /></span><FrameArtwork key={frame} frame={frame} mode="off" className="match-sequence-player__frame" /></> : <MatchAvatar name={name} src={avatar} />}</span></span>
      <strong className="match-sequence-player__name" title={name}><bdi dir="auto">{name}</bdi></strong>
      {identity?.title && <span className="match-sequence-player__title"><bdi dir="auto">{localized(identity.title.name, i18n.language, identity.title.topicName)}</bdi></span>}
      {identity?.overall && <span className="match-sequence-player__level">{t('progression.level', { level: identity.overall.level })}</span>}
      {country && <span className="match-sequence-player__rating">{country}</span>}
      {isBot ? <span className="match-sequence-player__rating">{t('matchSequence.bot')}</span> : mmr != null && <span className="match-sequence-player__rating">{new Intl.NumberFormat(i18n.language).format(mmr)} {t('matchSequence.topicMmr')}</span>}
    </div>
  </section>;
}

/** The server countdown drives elapsed choreography; it never blocks a question. */
export function MatchIntroduction({ countdown }: { countdown?: number }) {
  const root = useRef<HTMLElement>(null);
  const { t } = useTranslation();
  const motionEnabled = useMatchEntranceMotion();
  const openLeavePrompt = useMatchState(state => state.openLeavePrompt);
  const { user, left, right, topic, practice, isSpectator, saved } = useMatchIdentity();
  const leftId = left?.userId || (!isSpectator ? user?.userId : undefined);
  const leftIdentityState = useMatchPublicIdentityState(leftId);
  const rightIdentityState = useMatchPublicIdentityState(right?.userId);
  const leftIdentity = leftIdentityState.identity;
  const rightIdentity = rightIdentityState.identity;
  const hasPlayers = practice || Boolean(left && right);
  const leftAvatar = left?.avatarUrl || (!isSpectator ? user?.photoUrl : undefined);
  const rightAvatar = right?.avatarUrl;
  const leftAvatarMedia = useProfileImage(leftAvatar);
  const rightAvatarMedia = useProfileImage(rightAvatar);
  const avatarsReady = (!leftAvatar || leftAvatarMedia.status === 'ready' || leftAvatarMedia.status === 'error')
    && (!rightAvatar || rightAvatarMedia.status === 'ready' || rightAvatarMedia.status === 'error');
  const introductionReady = countdown != null && Boolean(left && right) && !isSpectator && !practice && avatarsReady;
  const { seconds, elapsedAtEntry } = useCountdownClock();
  // A short legacy countdown can have no timestamp. Enter at the part of the
  // sequence that still fits, without creating a second local countdown.
  const offset = Math.max(elapsedAtEntry, countdown != null && countdown < 2 ? 1700 - countdown * 800 : 0);
  useIntroHandoff(root, introductionReady && offset < 700, motionEnabled, t('matchUi.opponentFound'));
  const name = left?.username || (!isSpectator ? user?.displayName : undefined) || t('game.playerOne');
  return <main ref={root} className={'duel arena match-introduction match-sequence-intro' + (practice ? ' match-sequence-intro--solo' : '')} aria-labelledby="match-introduction-title" data-motion={motionEnabled ? 'running' : 'reduced'} data-sequence={countdown != null && hasPlayers ? 'countdown' : 'waiting'} data-avatar-media={avatarsReady ? 'ready' : 'loading'} style={{ '--sequence-offset': -offset + 'ms' } as CSSProperties}>
    <header className="match-sequence-header"><span>{topic?.name || t('matchUi.liveMatch')}<MatchRatingLabel /><SeasonAdmissionLabel /></span><button className="duel-icon-button" onClick={openLeavePrompt} aria-label={t('game.leave')}><XIcon size={20} /></button></header>
    <h1 id="match-introduction-title" className="match-sequence-sr-only">{t(practice ? 'matchSequence.practiceTitle' : isSpectator ? 'matchUi.spectating' : 'matchSequence.introTitle')}</h1>
    <div className="match-sequence-stage">
      <IntroPlayer userId={leftId} name={name} avatar={leftAvatar} customCover={left?.customCoverUrl} countryCode={left?.countryCode} isBot={left?.isBot} mmr={practice || saved ? undefined : left?.mmr} identity={leftIdentity} identitySettled={leftIdentityState.settled} />
      {!practice && <IntroPlayer userId={right?.userId} name={right?.username || t('game.playerTwo')} avatar={rightAvatar} customCover={right?.customCoverUrl} countryCode={right?.countryCode} isBot={right?.isBot} mmr={saved ? undefined : right?.mmr} identity={rightIdentity} identitySettled={rightIdentityState.settled} lower />}
      <div className="match-sequence-divider" aria-hidden="true">
        <span className="match-sequence-divider__line" />
        {!practice && hasPlayers && <>
          <i className="match-sequence-trail" /><i className="match-sequence-trail match-sequence-trail--right" />
          <i className="match-sequence-impact" />
        </>}
        <span className="match-sequence-divider__bolt"><MatchMedallion versus={!practice && hasPlayers} /></span>
      </div>
    </div>
    <div className="match-sequence-footer" role="status">{countdown != null ? <><span>{t(seconds > 0 ? 'matchSequence.startsIn' : saved ? 'savedChallenges.syncing' : practice ? 'matchUi.practiceStarting' : 'matchUi.startingTogether')}</span>{seconds > 0 && <strong aria-hidden="true">{seconds}</strong>}<span className="match-sequence-sr-only">{seconds > 0 ? t('matchUi.secondsLeft', { count: seconds }) : ''}</span></> : <span>{t(practice ? 'matchUi.preparingPractice' : 'matchUi.connectingPlayers')}</span>}</div>
  </main>;
}
