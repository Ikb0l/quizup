import { achievementLabel, localized, number, safeCoverId, safeFrameId } from './presentation';
import { useId, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AchievementItem, LevelProgress, RewardDefinition, RewardItem } from '../../shared/types/progression';
import { PlayerPortrait } from '../social/SocialUI';
import { ProgressFill } from '../ui/ProgressFill';
import { handleProgressionCoverError, progressionCoverSource } from './assets';
import '../../styles/progression-identity.css';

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
export function AchievementMedal({ family = 'level', tier = 1, earned = true, size = 88, compact = false, className = '' }: { family?: string; tier?: number; earned?: boolean; size?: number; compact?: boolean; className?: string }) {
  const safeTier = Math.min(4, Math.max(1, tier));
  return <span className={'progression-medal progression-medal--tier-' + safeTier + (earned ? ' is-earned' : ' is-locked') + (compact ? ' progression-medal--compact' : '') + (className ? ' ' + className : '')} style={{ '--medal-size': size + 'px' } as CSSProperties} aria-hidden="true">
    <span className="progression-medal__edge" />
    <span className="progression-medal__face">
      <svg className="progression-medal__engraving" viewBox="0 0 100 100" fill="none"><circle cx="50" cy="50" r="42" stroke="currentColor" strokeWidth=".75" /><path d="m50 9 1.7 4.3L56 15l-4.3 1.7L50 21l-1.7-4.3L44 15l4.3-1.7zM17 50h5m56 0h5" fill="currentColor" stroke="currentColor" strokeWidth=".6" /><path d="M27 77c-12-7-17-20-13-32M73 77c12-7 17-20 13-32" stroke="currentColor" strokeWidth=".7" /></svg>
      <ProgressionIcon family={family} tier={safeTier} size={Math.round(size * .43)} />
      {!compact && <span className="progression-medal__tier">{['I', 'II', 'III', 'IV'][safeTier - 1]}</span>}
    </span>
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
export function RewardArtwork({ reward, size = 48, name = 'BK', avatar }: { reward?: Pick<RewardDefinition, 'id' | 'kind'> & Partial<Pick<RewardDefinition, 'name'>> | null; size?: number; name?: string; avatar?: string }) {
  if (reward?.kind === 'frame' && safeFrameId(reward.id)) return <span className="progression-frame-art" style={{ '--reward-size': size + 'px' } as CSSProperties} aria-hidden="true"><ProgressionPortrait name={name} src={avatar} frameId={reward.id} /></span>;
  if (reward?.kind === 'cover' && safeCoverId(reward.id)) return <img key={reward.id} className="progression-cover-art" src={progressionCoverSource(reward.id)} width={600} height={280} alt="" loading="lazy" onError={event => handleProgressionCoverError(event, reward.id)} />;
  if (reward?.kind === 'title') return <span className={'progression-title-art' + (size < 40 ? ' progression-title-art--compact' : '')} style={{ '--reward-size': size + 'px' } as CSSProperties} aria-hidden="true"><span>Aa</span><svg viewBox="0 0 64 10" fill="none"><path d="M2 5h22m16 0h22" stroke="currentColor" strokeWidth=".6" /><path d="m32 1 2 4-2 4-2-4z" fill="currentColor" /></svg></span>;
  return <AchievementMedal size={size} compact />;
}
export function ProgressionPortrait({ name, src, frameId }: { name: string; src?: string; frameId?: string | null }) {
  const frame = safeFrameId(frameId);
  return <span className="progression-portrait"><PlayerPortrait name={name} src={src} />{frame && <img key={frame} className="progression-portrait__frame" src={'/assets/progression/' + frame + '.svg'} alt="" aria-hidden="true" onError={event => { event.currentTarget.hidden = true; }} />}</span>;
}
export function IdentityPreview({ name, avatar, title, frameId, coverId, dark = false, level, achievements = [] }: { name: string; avatar?: string; title?: RewardItem | null; frameId?: string | null; coverId?: string | null; dark?: boolean; level?: number; achievements?: AchievementItem[] }) {
  const { t, i18n } = useTranslation();
  const cover = safeCoverId(coverId);
  return <div className={'progression-preview progression-identity-preview' + (dark ? ' progression-preview--dark' : '')}>
    <div className={'progression-identity-preview__banner' + (!cover ? ' is-empty' : '')}>
      {cover && <img key={cover} className="progression-identity-preview__cover" src={progressionCoverSource(cover)} alt="" loading="lazy" onError={event => handleProgressionCoverError(event, cover)} />}
      {!cover && <svg className="progression-identity-preview__lines" viewBox="0 0 480 200" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="368" cy="106" r="104"/><circle cx="368" cy="106" r="139"/><circle cx="368" cy="106" r="174"/><path d="M0 173h480M262 0v200"/></svg>}
    </div>
    <div className="progression-identity-preview__body">
      <div className="progression-identity-preview__portrait"><ProgressionPortrait name={name} src={avatar} frameId={frameId} /></div>
      {level != null && <span className="progression-identity-preview__level">{t('progression.level', { level })}</span>}
      <strong className="progression-identity-preview__name"><bdi dir="auto">{name}</bdi></strong>
      {title && <span key={title.instanceId} className="progression-identity-preview__title"><bdi dir="auto">{localized(title.name, i18n.language, title.topicName)}</bdi></span>}
      {!!achievements.length && <div className="progression-identity-preview__showcase" aria-label={t('progression.featured')}>{achievements.slice(0, 3).map(item => <span key={item.id} title={achievementLabel(item, i18n.language)} aria-label={achievementLabel(item, i18n.language)}><AchievementMedal family={item.family} size={42} compact /></span>)}</div>}
    </div>
  </div>;
}
export function FeaturedAchievements({ items, onSelect }: { items: AchievementItem[]; onSelect?: (item: AchievementItem) => void }) {
  const { t, i18n } = useTranslation();
  if (!items.length) return null;
  return <div className="progression-featured" aria-label={t('progression.featured')}>
    {items.map(item => onSelect ? <button key={item.id} className="progression-badge" onClick={() => onSelect(item)} title={achievementLabel(item, i18n.language)}><AchievementMedal family={item.family} size={34} compact /><span>{achievementLabel(item, i18n.language)}</span></button>
      : <span key={item.id} className="progression-badge"><AchievementMedal family={item.family} size={34} compact /><span>{achievementLabel(item, i18n.language)}</span></span>)}
  </div>;
}
