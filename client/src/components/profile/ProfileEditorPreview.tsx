import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProgressionStore } from '../../stores/progressionStore';
import { OwnerProgressionIdentity } from '../progression/ProgressionSurfaces';
import { localized, safeCoverId } from '../progression/presentation';
import { CameraIcon, EyeIcon, PictureIcon } from '../ui/Icons';
import { ProfileHero } from './ProfileHero';
import type { CoverPreviewIdentity } from './ProfileCoverPreview';

export function ProfileEditorPreview({ identity, customCover, disabled, onPhoto, onCover, onPreview }: {
  identity: CoverPreviewIdentity; customCover?: string; disabled: boolean;
  onPhoto: () => void; onCover: () => void; onPreview: () => void;
}) {
  const { t, i18n } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const snapshot = useProgressionStore(state => state.ownerId === ownerId ? state.snapshot : null);
  const catalogue = useProgressionStore(state => state.catalogue);
  const coverId = snapshot?.enabled ? safeCoverId(snapshot.selections.coverId) : null;
  const definition = catalogue?.rewards.find(reward => reward.id === coverId);
  return <section className="profile-editor-preview" aria-label={t('profileEditor.design.livePreview')}>
    <div className="profile-editor-preview__heading"><span><i aria-hidden="true" />{t('profileEditor.design.livePreview')}</span><button type="button" className="profile-editor-text" disabled={disabled} onClick={onPreview}><EyeIcon size={17} />{t('profileEditor.design.fullPreview')}</button></div>
    <ProfileHero preview userId={ownerId || ''} name={identity.name || t('profile.defaultPlayerName')} avatar={identity.avatar}
      customCoverUrl={customCover} earnedCoverId={coverId} frameId={snapshot?.enabled ? snapshot.selections.frameId : null}
      identity={snapshot?.enabled ? <OwnerProgressionIdentity showLevel={false} /> : null} bio={identity.bio} countryCode={identity.countryCode}
      actions={<>
        <button type="button" className="profile-hero__action" disabled={disabled} onClick={onPhoto}><CameraIcon size={17} />{t('profileEditor.design.changePhoto')}</button>
        <button type="button" className="profile-hero__action" disabled={disabled} onClick={onCover}><PictureIcon size={17} />{t('profileEditor.design.changeCover')}</button>
      </>} />
    <div className="profile-editor-preview__source"><PictureIcon size={16} /><span>{t('profileEditor.design.' + (coverId ? 'rewardCover' : customCover ? 'customCover' : 'defaultCover'))}{definition && <bdi dir="auto"> · {localized(definition.name, i18n.language)}</bdi>}</span></div>
  </section>;
}
