import { SeasonAdmissionLabel } from '../seasons/SeasonMatchStatus';
import { EXTRA_FRAME_IDS } from '../progression/cosmeticAssets';
import { useTranslation } from 'react-i18next';
import { useRef, type CSSProperties } from 'react';
import { useIntroHandoff } from '../../hooks/useMatchHandoff';
import { useCountdownClock, useMatchIdentity, useMatchPublicIdentity } from '../../hooks/useMatchPresentation';
import { useMatchState } from '../../hooks/useMatchSession';
import type { PublicProgression } from '../../shared/types/progression';
import { XIcon } from '../ui/Icons';
import { MatchAvatar } from './MatchUI';
import { MatchMedallion } from './MatchMedallion';
import { MatchRatingLabel } from './MatchRatingLabel';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { useProfileImage } from '../../hooks/useProfileImage';
import { localized, safeFrameId } from '../progression/presentation';
import { handleProgressionCoverError, progressionCoverSource } from '../progression/assets';
import '../../styles/match-sequence.css';

function IntroPlayer({ userId, name, avatar, customCover, countryCode, isBot = false, mmr, identity, lower = false }: { userId?: string; name: string; avatar?: string; customCover?: string; countryCode?: string | null; isBot?: boolean; mmr?: number; identity?: PublicProgression; lower?: boolean }) {
  const { t, i18n } = useTranslation();
  const coverId = identity?.cover?.id;
  const preview = progressionCoverSource(coverId);
  const cover = useProfileImage(progressionCoverSource(coverId, true) || customCover);
  const frame = safeFrameId(identity?.frame?.id);
  const country = countryCode && /^[A-Z]{2}$/.test(countryCode) ? new Intl.DisplayNames([i18n.language.startsWith('uz') ? 'uz' : 'en'], { type: 'region' }).of(countryCode) : undefined;
  return <section className={'match-sequence-player' + (lower ? ' match-sequence-player--lower' : '')} aria-label={name} data-intro-player={userId}>
    {cover.src && <img key={cover.src} className="match-sequence-player__cover" src={cover.src} decoding="async" style={preview && preview !== cover.src ? { backgroundImage: `url("${preview}")` } : undefined} alt="" onError={event => handleProgressionCoverError(event, coverId)} />}
    <div className="match-sequence-player__identity">
      <span className="match-sequence-player__portrait"><MatchAvatar name={name} src={avatar} />{frame && <img key={frame} className="match-sequence-player__frame" data-sculpted={(EXTRA_FRAME_IDS as readonly string[]).includes(frame) || undefined} src={'/assets/progression/' + frame + '.svg'} alt="" aria-hidden="true" onError={event => { event.currentTarget.hidden = true; }} />}</span>
      <strong className="match-sequence-player__name"><bdi dir="auto">{name}</bdi></strong>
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
  const motionEnabled = useMotionEnabled();
  const openLeavePrompt = useMatchState(state => state.openLeavePrompt);
  const { user, left, right, topic, practice, isSpectator, saved } = useMatchIdentity();
  const leftId = left?.userId || (!isSpectator ? user?.userId : undefined);
  const leftIdentity = useMatchPublicIdentity(leftId);
  const rightIdentity = useMatchPublicIdentity(right?.userId);
  const hasPlayers = practice || Boolean(left && right);
  useIntroHandoff(root, countdown != null && Boolean(left && right) && !isSpectator && !practice, motionEnabled, t('matchUi.opponentFound'));
  const { seconds, elapsedAtEntry } = useCountdownClock();
  const name = left?.username || (!isSpectator ? user?.displayName : undefined) || t('game.playerOne');
  return <main ref={root} className={'duel arena match-introduction match-sequence-intro' + (practice ? ' match-sequence-intro--solo' : '')} aria-labelledby="match-introduction-title" data-motion={motionEnabled ? 'running' : 'reduced'} data-sequence={countdown != null && hasPlayers ? 'countdown' : 'waiting'} style={{ '--sequence-offset': -elapsedAtEntry + 'ms' } as CSSProperties}>
    <header className="match-sequence-header"><span>{topic?.name || t('matchUi.liveMatch')}<MatchRatingLabel /><SeasonAdmissionLabel /></span><button className="duel-icon-button" onClick={openLeavePrompt} aria-label={t('game.leave')}><XIcon size={20} /></button></header>
    <h1 id="match-introduction-title" className="match-sequence-sr-only">{t(practice ? 'matchSequence.practiceTitle' : isSpectator ? 'matchUi.spectating' : 'matchSequence.introTitle')}</h1>
    <div className="match-sequence-stage">
      <IntroPlayer userId={leftId} name={name} avatar={left?.avatarUrl || (!isSpectator ? user?.photoUrl : undefined)} customCover={left?.customCoverUrl} countryCode={left?.countryCode} isBot={left?.isBot} mmr={practice || saved ? undefined : left?.mmr} identity={leftIdentity} />
      {!practice && <IntroPlayer userId={right?.userId} name={right?.username || t('game.playerTwo')} avatar={right?.avatarUrl} customCover={right?.customCoverUrl} countryCode={right?.countryCode} isBot={right?.isBot} mmr={saved ? undefined : right?.mmr} identity={rightIdentity} lower />}
      <div className="match-sequence-divider" aria-hidden="true"><span className="match-sequence-divider__line" /><span className="match-sequence-divider__bolt"><MatchMedallion /></span></div>
    </div>
    <div className="match-sequence-footer" role="status">{countdown != null ? <><span>{t(seconds > 0 ? 'matchSequence.startsIn' : saved ? 'savedChallenges.syncing' : practice ? 'matchUi.practiceStarting' : 'matchUi.startingTogether')}</span>{seconds > 0 && <strong aria-hidden="true">{seconds}</strong>}<span className="match-sequence-sr-only">{seconds > 0 ? t('matchUi.secondsLeft', { count: seconds }) : ''}</span></> : <span>{t(practice ? 'matchUi.preparingPractice' : 'matchUi.connectingPlayers')}</span>}</div>
  </main>;
}
