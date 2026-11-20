import { useTranslation } from 'react-i18next';
import type { EditableProfile, ProfileAvatarChange } from '../../shared/types/profile';
import { useProfileImage } from '../../hooks/useProfileImage';
import { useProgressionStore } from '../../stores/progressionStore';
import { useAuthStore } from '../../stores/authStore';
import { PlayerPortrait, SocialDialog } from '../social/SocialUI';
import { CheckIcon, ChevronRightIcon, PictureIcon, UploadIcon } from '../ui/Icons';
import { handleProgressionCoverError, progressionCoverSource, progressionCoverSrcSet } from '../progression/assets';
import { localized } from '../progression/presentation';

export function ProfilePhotoPicker({ base, name, avatar, selection, busy, error, onChoose, onUpload, onClose }: {
  base: EditableProfile; name: string; avatar?: string; selection?: ProfileAvatarChange; busy: boolean; error?: string;
  onChoose: (avatar: ProfileAvatarChange) => void; onUpload: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const mode = selection?.kind || base.avatarMode;
  const choose = (value: ProfileAvatarChange) => { onChoose(value); onClose(); };
  return <SocialDialog title={t('profileEditor.design.changePhoto')} onClose={onClose} busy={busy} variant="profile">
    <div className="profile-photo-picker">
      <div className="profile-photo-picker__current"><PlayerPortrait name={name} src={avatar} /><div><strong>{t('profileEditor.design.yourPhoto')}</strong><p>{t('profileEditor.design.photoHint')}</p></div></div>
      <button type="button" className="profile-editor-upload" disabled={busy} onClick={onUpload}><UploadIcon size={22} /><span><strong>{t('profileEditor.uploadPhoto')}</strong><small>{t('profileEditor.imageHint')}</small></span><ChevronRightIcon size={19} /></button>
      {!!base.telegramAvatarUrl && <button type="button" className="profile-editor-provider" disabled={busy} onClick={() => choose({ kind: 'telegram' })}><PlayerPortrait name={name} src={base.telegramAvatarUrl} /><span>{t('profileEditor.useTelegram')}</span>{mode === 'telegram' && <CheckIcon size={18} />}</button>}
      <h3>{t('profileEditor.avatarChoices')}</h3>
      <div className="profile-editor-avatar-choices" role="group" aria-label={t('profileEditor.avatarChoices')}>
        <button type="button" disabled={busy} aria-pressed={mode === 'none'} onClick={() => choose({ kind: 'none' })}><span className="profile-avatar-option"><PlayerPortrait name={name} />{mode === 'none' && <CheckIcon size={16} />}</span><span>{t('profileEditor.initials')}</span></button>
        {base.presets.map(id => <button type="button" key={id} disabled={busy} aria-pressed={avatar === '/art/avatars/' + id + '.svg'} onClick={() => choose({ kind: 'preset', id })}><span className="profile-avatar-option"><img src={'/art/avatars/' + id + '.svg'} alt="" width="60" height="60" />{avatar === '/art/avatars/' + id + '.svg' && <CheckIcon size={16} />}</span><span>{t('profileEditor.presets.' + id)}</span></button>)}
      </div>
      {avatar && <button type="button" className="profile-editor-text profile-editor-text--muted" disabled={busy} onClick={() => choose({ kind: 'none' })}>{t('profileEditor.removePhoto')}</button>}
      {busy && <p role="status" className="profile-editor-help">{t('profileEditor.preparing')}</p>}
      {error && <p data-feedback="notice" role="alert" className="profile-editor-error">{t('profileEditor.errors.' + error)}</p>}
    </div>
  </SocialDialog>;
}

export function ProfileCoverPicker({ customCover, earnedCoverId, pending, busy, error, onUpload, onRemove, onRewards, onClose }: {
  customCover?: string; earnedCoverId: string | null; pending: boolean; busy: boolean; error?: string;
  onUpload: () => void; onRemove: () => void; onRewards?: () => void; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const catalogue = useProgressionStore(state => state.ownerId === ownerId ? state.catalogue : null);
  const { src, status, loading, error: mediaError } = useProfileImage(customCover);
  const definition = catalogue?.rewards.find(reward => reward.id === earnedCoverId);
  const coverName = earnedCoverId ? localized(definition?.name, i18n.language) || t('profileEditor.design.rewardCover') : t('profileEditor.design.' + (customCover ? 'customCover' : 'defaultCover'));
  const customPending = !earnedCoverId && !!customCover && (status === 'idle' || status === 'loading');
  const coverSource = earnedCoverId ? progressionCoverSource(earnedCoverId) : src || (customPending ? undefined : '/art/library-cover.webp');
  return <SocialDialog title={t('profileEditor.design.changeCover')} onClose={onClose} busy={busy} variant="profile">
    <div className="profile-cover-picker">
      <div className="profile-cover-picker__current" data-cover-state={customPending ? 'loading' : coverSource ? 'ready' : 'fallback'}>{coverSource && <img src={coverSource} srcSet={progressionCoverSrcSet(earnedCoverId)} sizes="(max-width: 540px) 90vw, 440px" alt="" onError={event => {
        if (earnedCoverId) handleProgressionCoverError(event, earnedCoverId);
        else if (!event.currentTarget.src.endsWith('/art/library-cover.webp')) event.currentTarget.src = '/art/library-cover.webp';
        else event.currentTarget.hidden = true;
      }} />}<div><span>{t('profileEditor.design.activeCover')}</span><strong><bdi dir="auto">{coverName}</bdi></strong></div><CheckIcon size={21} /></div>
      {earnedCoverId && <div className="profile-cover-picker__notice"><p>{t('profileEditor.design.rewardCoverHint')}</p>{onRewards && <button type="button" className="profile-editor-text" disabled={busy} onClick={onRewards}>{t('profileEditor.design.manageStyle')}<ChevronRightIcon size={17} /></button>}</div>}
      <button type="button" className="profile-editor-upload" disabled={busy} onClick={onUpload}><UploadIcon size={22} /><span><strong>{t('profileEditor.uploadCover')}</strong><small>{t('profileEditor.imageHint')}</small></span><ChevronRightIcon size={19} /></button>
      {!!customCover && <div className="profile-cover-picker__upload">{src ? <img src={src} alt="" /> : <PictureIcon size={28} />}<div><strong>{t('profileEditor.design.customCover')}</strong><span>{t(loading ? 'common.loading' : mediaError ? 'profileEditor.design.imageUnavailable' : pending ? 'profileEditor.design.unsaved' : earnedCoverId ? 'profileEditor.design.savedForLater' : 'profileEditor.design.activeCover')}</span></div><button type="button" className="profile-editor-text profile-editor-text--muted" disabled={busy} onClick={onRemove}>{t('profileEditor.removePhoto')}</button></div>}
      {!earnedCoverId && onRewards && <button type="button" className="profile-editor-text" disabled={busy} onClick={onRewards}>{t('profileEditor.design.browseCovers')}<ChevronRightIcon size={17} /></button>}
      {busy && <p role="status" className="profile-editor-help">{t('profileEditor.preparing')}</p>}
      {error && <p data-feedback="notice" role="alert" className="profile-editor-error">{t('profileEditor.errors.' + error)}</p>}
    </div>
  </SocialDialog>;
}
