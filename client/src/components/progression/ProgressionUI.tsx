import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { SeasonCosmeticArtwork, SeasonTitleEmblem } from '../seasons/SeasonCosmeticArtwork';
import { useRewardRenderer } from '../../hooks/useRewardRenderer';
import { achievementLabel, achievementTier, localized, number, safeCoverId, safeFrameId } from './presentation';
import { useId, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AchievementItem, LevelProgress, RewardDefinition, RewardItem } from '../../shared/types/progression';
import { PlayerPortrait } from '../social/SocialUI';
import { ProgressFill } from '../ui/ProgressFill';
import { handleProgressionCoverError, progressionCoverSource, progressionCoverSrcSet } from './assets';
import { PortraitIgnition } from '../ui/PortraitIgnition';
import { FrameArtwork, type FrameMotion } from './FrameArtwork';
import { AwardArtwork } from './AwardArtwork';
import { useProgressionStore } from '../../stores/progressionStore';
import '../../styles/progression-identity.css';

type ArtworkSize = number | 'browse' | 'detail';
const artworkCssSize = (size: ArtworkSize) => typeof size === 'number' ? size + 'px' : 'var(--reward-' + size + '-size)';

const icons: Record<string, ReactNode> = {
  first_completion: <><path d="M9 24h16v8H9zM15 17h16v7M21 10h13v7"/><path d="m29 8 4-4 4 4M33 4v9"/></>,
  completed_sessions: <><rect x="8" y="7" width="24" height="27" rx="4"/><path d="M14 4v6M26 4v6M8 15h24m-16 10 3 3 6-8"/></>,
  correct_answers: <><path d="M14 29h12m-11 5h10M12 23a12 12 0 1 1 16 0l-2 6H14z"/><path d="m15 16 4 4 7-7"/></>,
  learning_days: <><circle cx="20" cy="20" r="9"/><path d="M20 3v4m0 26v4M3 20h4m26 0h4M8 8l3 3m18 18 3 3M8 32l3-3M29 11l3-3M20 14v7l4 3"/></>,
  topic_breadth: <><circle cx="20" cy="20" r="15"/><path d="m25 14-3 9-9 3 3-9zM20 2v5m0 26v5M2 20h5m26 0h5"/></>,
  human_wins: <><path d="M12 5h16v10a8 8 0 0 1-16 0zM12 9H6v6a7 7 0 0 0 9 6m13-12h6v6a7 7 0 0 1-9 6M20 23v9m-8 3h16M16 32h8"/></>,
  perfect_match: <><path d="m20 4 4 11 12 1-9 8 3 12-10-7-10 7 3-12-9-8 12-1z"/></>,
  corrected_items: <><path d="M31 15A13 13 0 1 0 32 25M31 6v10H21"/><path d="m14 21 5 5 8-10"/></>,
  tournament_debut: <><path d="M7 5v30M8 6h25l-5 7 5 7H8M14 28h19m-6-6 6 6-6 6"/></>,
  tournament_champion: <><path d="m6 12 7 7 7-13 7 13 7-7-4 19H10zM10 35h20"/><circle cx="20" cy="23" r="2"/></>,
};
export function ProgressionIcon({ family = 'level', tier = 1, size = 40 }: { family?: string; tier?: number; size?: number }) {
  return <svg className={'progression-icon progression-icon--tier-' + Math.min(4, Math.max(1, tier))} width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {icons[family] || <><path d="m20 3 15 9v17l-15 8-15-8V12z"/><path d="m13 22 7-10 7 10m-7-10v17"/></>}
  </svg>;
}
export function AchievementMedal({ family = 'level', tier = 1, earned = true, size = 88, compact = false, className = '' }: { family?: string; tier?: number; earned?: boolean; size?: ArtworkSize; compact?: boolean; className?: string }) {
  const safeTier = Math.min(4, Math.max(1, Math.trunc(tier) || 1));
  return <span className={'progression-medal progression-medal--object progression-medal--tier-' + safeTier + (earned ? ' is-earned' : ' is-locked') + (compact ? ' progression-medal--compact' : '') + (className ? ' ' + className : '')} data-artwork-size={typeof size === 'string' ? size : undefined} style={{ '--medal-size': artworkCssSize(size) } as CSSProperties} aria-hidden="true">
    <AwardArtwork family={family} tier={safeTier} compact={compact || (typeof size === 'number' && size < 56)} moving={earned} />
  </span>;
}
export function LevelBar({ progress, topic = false, compact = false }: { progress: LevelProgress; topic?: boolean; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const id = useId(), max = progress.nextLevelXp == null;
  const span = max ? 1 : Math.max(1, progress.nextLevelXp! - progress.levelStartXp);
  const fraction = max ? 1 : Math.max(0, Math.min(1, progress.xpIntoLevel / span));
  return <div className={'progression-level' + (compact ? ' progression-level--compact' : '')}>
    <div className="progression-level__labels"><strong id={id}>{t(topic ? 'progression.topicLevel' : 'progression.level', { level: progress.level })}</strong>
      <span>{max ? t('progression.maxLevel') : t('progression.level', { level: progress.level + 1 })}</span></div>
    <div className="progression-meter" role="progressbar" aria-labelledby={id} aria-valuemin={0} aria-valuemax={span} aria-valuenow={max ? 1 : Math.min(span, progress.xpIntoLevel)} aria-valuetext={t(max ? 'progression.maxXp' : 'progression.remaining', { xp: number(max ? progress.xp : progress.xpRemaining, i18n.language) })}><ProgressFill fraction={fraction} /></div>
    <div className="progression-level__labels"><small>{t('progression.totalXp', { xp: number(progress.xp, i18n.language) })}</small><small>{t(max ? 'progression.keepLearning' : 'progression.remaining', { xp: number(progress.xpRemaining, i18n.language) })}</small></div>
  </div>;
}
export function RewardArtwork({ reward, size = 48, name = 'BK', avatar, frameMotion = 'hover' }: { reward?: Pick<RewardDefinition, 'id' | 'kind'> & Partial<Pick<RewardDefinition, 'name'>> | null; size?: ArtworkSize; name?: string; avatar?: string; frameMotion?: FrameMotion }) {
  const seasonal = seasonCosmeticById(reward?.id);
  const small = typeof size === 'number' && size < 60;
  const tiny = typeof size === 'number' && size < 40;
  const sizeClass = typeof size === 'string' ? ' reward-artwork--' + size : '';
  const cssSize = artworkCssSize(size);
  if (seasonal && seasonal.kind === reward?.kind && seasonal.kind !== 'frame') return <SeasonCosmeticArtwork id={seasonal.id} motion={tiny ? 'off' : frameMotion} size={seasonal.kind === 'title' ? (typeof size === 'number' ? size : cssSize) : undefined} className={(seasonal.kind === 'cover' ? 'progression-cover-art' : 'progression-title-art') + sizeClass} />;
  if (reward?.kind === 'frame' && safeFrameId(reward.id)) return <span className={'progression-frame-art' + sizeClass} style={{ '--reward-size': cssSize } as CSSProperties} aria-hidden="true"><ProgressionPortrait name={name} src={avatar} frameId={reward.id} effect={small ? 'off' : frameMotion} /></span>;
  if (reward?.kind === 'cover' && safeCoverId(reward.id)) return <img key={reward.id} className={'progression-cover-art' + sizeClass} src={progressionCoverSource(reward.id)} srcSet={progressionCoverSrcSet(reward.id)} sizes="(max-width: 700px) 90vw, 480px" decoding="async" width={1500} height={600} alt="" loading="lazy" onError={event => handleProgressionCoverError(event, reward.id)} />;
  if (reward?.kind === 'title') return <span className={'progression-title-art' + sizeClass + (tiny ? ' progression-title-art--compact' : '')} style={{ '--reward-size': cssSize } as CSSProperties} aria-hidden="true"><span>Aa</span><svg viewBox="0 0 64 10" fill="none"><path d="M2 5h22m16 0h22" stroke="currentColor" strokeWidth=".6" /><path d="m32 1 2 4-2 4-2-4z" fill="currentColor" /></svg></span>;
  return <AchievementMedal size={size} compact />;
}
export function ProgressionPortrait({ name, src, frameId, effect = 'ambient', hero = false }: { hero?: boolean; name: string; src?: string; frameId?: string | null; effect?: FrameMotion }) {
  const frame = useRewardRenderer(frameId, 'frame');
  return <span className={'progression-portrait' + (frame ? ' progression-portrait--ornate' : '')} data-frame={frame}>
    {hero && frame && (frame.startsWith('season_ember') || frame === 'engraved_bronze') &&
      <PortraitIgnition key={frame} size="profile" active={effect !== 'off'} />}
    {frame ? <span className="progression-portrait__aperture"><PlayerPortrait name={name} src={src} /></span> : <PlayerPortrait name={name} src={src} />}
    {frame && <FrameArtwork key={frame} frame={frame} mode={effect} />}
  </span>;
}
export function IdentityPreview({ name, avatar, title, frameId, coverId, dark = false, level, achievements = [] }: { name: string; avatar?: string; title?: RewardItem | null; frameId?: string | null; coverId?: string | null; dark?: boolean; level?: number; achievements?: AchievementItem[] }) {
  const { t, i18n } = useTranslation();
  const definitions = useProgressionStore(state => state.catalogue?.achievements);
  const cover = useRewardRenderer(coverId, 'cover');
  return <div className={'progression-preview progression-identity-preview' + (dark ? ' progression-preview--dark' : '')}>
    <div className={'progression-identity-preview__banner' + (!cover ? ' is-empty' : '')}>
      {seasonCosmeticById(cover) ? <SeasonCosmeticArtwork key={cover} id={cover!} className="progression-identity-preview__cover" motion="reveal" /> : cover && <img key={cover} className="progression-identity-preview__cover" src={progressionCoverSource(cover)} srcSet={progressionCoverSrcSet(cover)} sizes="(max-width: 700px) 90vw, 480px" decoding="async" alt="" loading="lazy" onError={event => handleProgressionCoverError(event, cover)} />}
      {!cover && <svg className="progression-identity-preview__lines" viewBox="0 0 480 200" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="368" cy="106" r="104"/><circle cx="368" cy="106" r="139"/><circle cx="368" cy="106" r="174"/><path d="M0 173h480M262 0v200"/></svg>}
    </div>
    <div className="progression-identity-preview__body">
      <div className="progression-identity-preview__portrait"><ProgressionPortrait name={name} src={avatar} frameId={frameId} /></div>
      {level != null && <span className="progression-identity-preview__level">{t('progression.level', { level })}</span>}
      <strong className="progression-identity-preview__name"><bdi dir="auto">{name}</bdi></strong>
      {title && <span key={title.instanceId} className="progression-identity-preview__title"><SeasonTitleEmblem id={title.id} asset={title.asset} /><bdi dir="auto">{localized(title.name, i18n.language, title.topicName)}</bdi></span>}
      {!!achievements.length && <div className="progression-identity-preview__showcase" aria-label={t('progression.featured')}>{achievements.slice(0, 3).map(item => <span key={item.id} title={achievementLabel(item, i18n.language)} aria-label={achievementLabel(item, i18n.language)}><AchievementMedal family={item.family} tier={achievementTier(item, definitions)} size={42} compact /></span>)}</div>}
    </div>
  </div>;
}
export function FeaturedAchievements({ items, onSelect }: { items: AchievementItem[]; onSelect?: (item: AchievementItem) => void }) {
  const { t, i18n } = useTranslation();
  const definitions = useProgressionStore(state => state.catalogue?.achievements);
  if (!items.length) return null;
  return <div className="progression-featured" aria-label={t('progression.featured')}>
    {items.map(item => onSelect ? <button key={item.id} className="progression-badge" onClick={() => onSelect(item)} title={achievementLabel(item, i18n.language)}><AchievementMedal family={item.family} tier={achievementTier(item, definitions)} size={34} compact /><span>{achievementLabel(item, i18n.language)}</span></button>
      : <span key={item.id} className="progression-badge"><AchievementMedal family={item.family} tier={achievementTier(item, definitions)} size={34} compact /><span>{achievementLabel(item, i18n.language)}</span></span>)}
  </div>;
}
