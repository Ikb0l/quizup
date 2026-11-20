import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { SeasonProfileEntry } from '../seasons/SeasonEntry';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProgressionStore } from '../../stores/progressionStore';
import { useAuthStore } from '../../stores/authStore';
import type { ProgressionSelections, RewardItem } from '../../shared/types/progression';
import { achievementLabel, achievementTier, localized } from './presentation';
import { AchievementMedal, IdentityPreview, RewardArtwork } from './ProgressionUI';
import { CollectionStatus } from './ProgressionCollectionStatus';
import { CheckIcon, XIcon } from '../ui/Icons';
import '../../styles/progression-open-layout.css';

function OrderIcon({ later = false }: { later?: boolean }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={later ? 'm7 10 5 5 5-5' : 'm7 14 5-5 5 5'} /></svg>;
}
export function RewardEditor() {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const user = useAuthStore(state => state.user);
  const [kind, setKind] = useState<RewardItem['kind']>('title');
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [draft, setDraft] = useState<ProgressionSelections>(store.snapshot!.selections);
  const [revision, setRevision] = useState(store.snapshot!.revision);
  const [saved, setSaved] = useState(false);
  const [tryOn, setTryOn] = useState<RewardItem | null>(null);
  const previewRef = useRef<HTMLElement>(null);
  const showPreview = () => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!document.querySelector('.reduced-motion, [data-reduced-motion=true]');
    previewRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };
  const selectedId = draft[kind === 'title' ? 'titleId' : kind === 'frame' ? 'frameId' : 'coverId'];
  const ownIdentity = store.ownerId ? store.publicPlayers[store.ownerId + ':identity'] : null;
  const title = store.rewards.find(reward => reward.instanceId === draft.titleId) || (ownIdentity?.title?.instanceId === draft.titleId ? ownIdentity.title : undefined);
  const fetchIdentity = store.publicPlayer;
  const missingTitle = !!draft.titleId && !store.rewards.some(reward => reward.instanceId === draft.titleId);
  useEffect(() => { if (store.ownerId && missingTitle) void fetchIdentity(store.ownerId); }, [store.ownerId, store.publicRevision, missingTitle, fetchIdentity]);
  const levels = new Map(store.catalogue?.milestones.filter(item => item.scope === 'overall').flatMap(item => item.rewardIds.map(id => [id, item.level] as const)));
  const rewards = store.rewards.filter(reward => reward.kind === kind && (!ownedOnly || reward.owned))
    .sort((a, b) => kind === 'title' ? 0 : (levels.get(a.id) ?? Infinity) - (levels.get(b.id) ?? Infinity));
  const changed = JSON.stringify(draft) !== JSON.stringify(store.snapshot!.selections);
  const select = (instanceId: string | null) => { setTryOn(null); setSaved(false); setDraft(value => ({ ...value, [kind === 'title' ? 'titleId' : kind === 'frame' ? 'frameId' : 'coverId']: instanceId })); };
  const move = (index: number, direction: -1 | 1) => { setSaved(false); setDraft(value => {
    const showcaseIds = [...value.showcaseIds]; [showcaseIds[index], showcaseIds[index + direction]] = [showcaseIds[index + direction], showcaseIds[index]]; return { ...value, showcaseIds };
  }); };
  const displayName = user?.displayName || user?.username || t('profile.defaultPlayerName');
  const preview = tryOn ? { ...draft, [tryOn.kind === 'title' ? 'titleId' : tryOn.kind === 'frame' ? 'frameId' : 'coverId']: tryOn.instanceId } : draft;
  const previewTitle = tryOn?.kind === 'title' ? tryOn : title;
  return <section className="progression-identity-editor progression-identity-editor--open" aria-label={t('progression.identityEditor')}>
    {missingTitle && !title && <p className="progression-notice" role="status">{t(store.ownerId && store.publicErrors[store.ownerId + ':identity'] ? 'progression.titleUnavailable' : 'progression.titleLoading')}{store.ownerId && store.publicErrors[store.ownerId + ':identity'] && <button className="duel-text-button" onClick={() => void fetchIdentity(store.ownerId!)}>{t('common.retry')}</button>}</p>}
    <div className="progression-editor-layout"><aside className="progression-editor-preview" ref={previewRef}>
      <IdentityPreview name={displayName} avatar={user?.photoUrl} title={previewTitle} frameId={preview.frameId} coverId={preview.coverId} level={store.snapshot!.enabled ? store.snapshot!.overall.level : undefined} achievements={draft.showcaseIds.flatMap(id => { const item = store.achievements.find(achievement => achievement.id === id); return item ? [item] : []; })} />
      {tryOn && <div className="progression-try-on" role="status"><strong>{t('progression.design.previewOnly')}</strong><p>{localized(tryOn.requirement, i18n.language, tryOn.topicName)}</p><button className="duel-text-button" onClick={() => setTryOn(null)}>{t('progression.design.endPreview')}</button></div>}
    </aside><div className="progression-editor-collection">
    <div className="progression-pills progression-reward-tabs" role="group" aria-label={t('progression.rewardType')}>{(['title', 'frame', 'cover'] as const).map(value => <button key={value} aria-pressed={kind === value} onClick={() => { setKind(value); setTryOn(null); }}>{t('progression.rewardTabs.' + value)}<small aria-hidden="true">{store.rewards.filter(reward => reward.kind === value && reward.owned).length}</small></button>)}</div>
    <div className="progression-reward-toolbar"><p>{t('progression.design.kindHints.' + kind)}</p><label className="progression-check"><input type="checkbox" checked={ownedOnly} onChange={event => setOwnedOnly(event.target.checked)} />{t('progression.ownedOnly')}</label></div>
    <button className={'progression-reward-card progression-reward-default' + (!selectedId && !tryOn ? ' is-selected' : '')} aria-pressed={!selectedId && !tryOn} onClick={() => select(null)}><strong>{t('progression.defaults.' + kind)}</strong>{!selectedId && !tryOn && <CheckIcon size={18} />}</button>
    <div className={'progression-reward-grid progression-reward-grid--' + kind} key={kind}>
      {rewards.map(reward => {
        const active = tryOn ? tryOn.instanceId === reward.instanceId : selectedId === reward.instanceId;
        return <button key={reward.instanceId} className={'progression-reward-card' + (active ? ' is-selected' : '') + (!reward.owned ? ' is-locked' : '')} aria-pressed={active} onClick={() => { if (reward.owned) select(reward.instanceId); else { setTryOn(reward); if (window.matchMedia('(max-width: 640px)').matches) requestAnimationFrame(showPreview); } }}>
        {(kind !== 'title' || seasonCosmeticById(reward.id)) && <RewardArtwork reward={reward} name={displayName} avatar={user?.photoUrl} size="browse" />}<span className="progression-reward-copy"><strong><bdi dir="auto">{localized(reward.name, i18n.language, reward.topicName)}</bdi></strong><span>{localized(reward.requirement, i18n.language, reward.topicName)}</span>{(reward.permanent || reward.instanceId.startsWith('season:')) && <span className="season-collection-origin">{reward.origin?.seasonNumber ? t('season.seasonOrigin', { number: reward.origin.seasonNumber }) : t('season.permanent')}</span>}<small>{t(tryOn?.instanceId === reward.instanceId ? 'progression.design.tryingOn' : selectedId === reward.instanceId ? 'progression.selected' : reward.equipped ? 'progression.equipped' : reward.owned ? 'progression.preview' : 'progression.design.lockedPreview')}</small></span><span className="progression-selection-mark" aria-hidden="true">{active ? <CheckIcon size={18} /> : !reward.owned ? <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3.5" y="7" width="9" height="7" rx="2"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg> : null}</span>
      </button>; })}</div><CollectionStatus kind="rewards" />
      </div></div>
    <SeasonProfileEntry />
    {store.snapshot!.enabled && <section className="progression-showcase-editor"><h3>{t('progression.featured')}</h3><p>{t('progression.showcaseHint')}</p><ol>{[0, 1, 2].map(index => {
      const achievement = store.achievements.find(item => item.id === draft.showcaseIds[index]);
      return <li key={index}><span className="progression-slot-number">{achievement ? <AchievementMedal family={achievement.family} tier={achievementTier(achievement, store.catalogue?.achievements)} size={48} earned /> : index + 1}</span><span>{achievement ? achievementLabel(achievement, i18n.language) : t('progression.emptySlot')}</span>{achievement && <div><button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t('progression.moveEarlier')}><OrderIcon /></button><button type="button" disabled={index === draft.showcaseIds.length - 1} onClick={() => move(index, 1)} aria-label={t('progression.moveLater')}><OrderIcon later /></button><button type="button" aria-label={t('progression.removeFeatured', { name: achievementLabel(achievement, i18n.language) })} onClick={() => { setSaved(false); setDraft(value => ({ ...value, showcaseIds: value.showcaseIds.filter(id => id !== achievement.id) })); }}><XIcon size={17} /></button></div>}</li>;
    })}</ol>
      <label>{t('progression.addAchievement')}<select value="" disabled={draft.showcaseIds.length >= 3} onChange={event => { const id = event.target.value; setSaved(false); if (id) setDraft(value => ({ ...value, showcaseIds: [...value.showcaseIds, id] })); }}><option value="">{t('progression.chooseAchievement')}</option>{store.achievements.filter(item => item.earned && !draft.showcaseIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{achievementLabel(item, i18n.language)}</option>)}</select></label><CollectionStatus kind="achievements" />
    </section>}
    <p className="progression-muted">{t('progression.showcaseDisclosure')}{title?.topicId && ' ' + t('progression.topicTitleDisclosure', { topic: title.topicName })}</p>
    {(changed || store.saving || store.saveError || saved) && <div className="progression-save-bar">
      {changed && !saved && !store.saveError && <span className="progression-save-hint">{t('progression.design.unsaved')}</span>}{store.saveError && <p data-feedback="notice" role="alert">{t('progression.saveErrors.' + store.saveError)}</p>}{saved && <p role="status">{t('progression.saved')}</p>}
      {store.saveError === 'stale' && <button className="duel-text-button" onClick={() => { setTryOn(null); setDraft(store.snapshot!.selections); setRevision(store.snapshot!.revision); }}>{t('progression.useLatestSelections')}</button>}
      {changed && <button className="duel-text-button" disabled={store.saving} onClick={() => { setDraft(store.snapshot!.selections); setRevision(store.snapshot!.revision); setTryOn(null); setSaved(false); }}>{t('progression.design.discard')}</button>}
      <button className="duel-button" disabled={store.saving || !changed} onClick={async () => {
        const ok = await store.save({ selections: draft }, revision);
        if (ok) { setTryOn(null); setSaved(true); setRevision(useProgressionStore.getState().snapshot!.revision); }
        else if (useProgressionStore.getState().saveError === 'stale') setRevision(useProgressionStore.getState().snapshot!.revision);
      }}>{t(store.saving ? 'settings.saving' : store.saveError === 'stale' ? 'progression.saveMySelections' : 'common.save')}</button>
    </div>}
  </section>;
}
