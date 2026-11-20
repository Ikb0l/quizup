import { hasPermanentSelections, useRewardRenderer } from '../../hooks/useRewardRenderer';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { useAuthStore } from '../../stores/authStore';
import { useProfileStore } from '../../stores/profileStore';
import { useProgressionStore } from '../../stores/progressionStore';
import type { ProgressionSection } from '../../shared/types/progression';
import type { EditableProfile, ProfileAvatarChange, ProfileImageChange, ProfileUpdate } from '../../shared/types/profile';
import { SocialDialog } from '../social/SocialUI';
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, EyeIcon, GlobeIcon, SparklesIcon } from '../ui/Icons';
import { AchievementMedal, ProgressionPortrait } from '../progression/ProgressionUI';
import { achievementTier, localized } from '../progression/presentation';
import { ProfileCropDialog } from './ProfileCropDialog';
import { ProfileCoverPreview } from './ProfileCoverPreview';
import { ProfileEditorPreview } from './ProfileEditorPreview';
import { ProfileCoverPicker, ProfilePhotoPicker } from './ProfileAppearancePicker';
import { readCropImage, type CropImage, type ProfileImageSlot } from './imageProcessing';
import { countryName, PROFILE_COUNTRIES } from './countries';
import '../../styles/profile-editor.css';

type Draft = { displayName: string; bio: string; countryCode: string; avatar?: ProfileAvatarChange; cover?: ProfileImageChange };
type CachedDraft = { ownerId: string; base: EditableProfile; draft: Draft };
let cachedDraft: CachedDraft | null = null;
useAuthStore.subscribe((state, previous) => { if (state.user?.userId !== previous.user?.userId || (previous.isAuthenticated && !state.isAuthenticated)) cachedDraft = null; });
const draftFrom = (profile: EditableProfile): Draft => ({ displayName: profile.displayName, bio: profile.bio, countryCode: profile.countryCode || '' });
const imageError = (error: unknown) => error instanceof Error && ['imageType', 'imageSize', 'imageDimensions'].includes(error.message) ? error.message : 'imageType';

type ProfileEditorProps = { onClose: () => void; onOpenProgression?: (section: ProgressionSection) => void };
export function ProfileEditor(props: ProfileEditorProps) {
  const ownerId = useAuthStore(state => state.user?.userId);
  // A different account starts a separate edit session, including image and save state.
  return <ProfileEditorSession key={ownerId} {...props} />;
}

function ProfileEditorSession({ onClose, onOpenProgression }: ProfileEditorProps) {
  const { t, i18n } = useTranslation();
  const user = useAuthStore(state => state.user);
  const countries = useMemo(() => PROFILE_COUNTRIES.map(code => ({ code, name: countryName(code, i18n.language) })).sort((a, b) => a.name.localeCompare(b.name, i18n.language)), [i18n.language]);
  const ownerId = user?.userId;
  const previous = cachedDraft?.ownerId === ownerId ? cachedDraft : null;
  const [base, setBase] = useState<EditableProfile | null>(previous?.base || null);
  const [draft, setDraft] = useState<Draft | null>(previous?.draft || null);
  const [loading, setLoading] = useState(!previous), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [imageBusy, setImageBusy] = useState(false), [crop, setCrop] = useState<{ slot: ProfileImageSlot; image: CropImage } | null>(null);
  const [picker, setPicker] = useState<'photo' | 'cover' | 'preview' | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSequence = useRef(0), mounted = useRef(true), fileSequence = useRef(0);
  const uploadInput = useRef<HTMLInputElement>(null), coverInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef<{ key: string; request: ProfileUpdate } | null>(null);
  const progression = useProgressionStore(state => state.ownerId === ownerId ? state.snapshot : null);
  const catalogue = useProgressionStore(state => state.ownerId === ownerId ? state.catalogue : null);
  const current = () => mounted.current && !!ownerId && useAuthStore.getState().user?.userId === ownerId;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!ownerId) return;
    const sequence = ++requestSequence.current;
    let cancelled = false;
    void nakama.rpc<EditableProfile>('get_profile_editor', {}).then(value => {
      if (cancelled || requestSequence.current !== sequence || useAuthStore.getState().user?.userId !== ownerId || value.userId !== ownerId) return;
      const saved = cachedDraft?.ownerId === ownerId ? cachedDraft : null;
      setBase(value); setDraft(saved?.draft || draftFrom(value)); setLoading(false);
      if (saved && saved.base.revision !== value.revision) setError('stale');
    }).catch(() => { if (!cancelled && useAuthStore.getState().user?.userId === ownerId) { setLoading(false); setError('load'); } });
    return () => { cancelled = true; };
  }, [ownerId, reloadKey]);
  useEffect(() => () => { crop?.image.close(); }, [crop]);
  useEffect(() => {
    const field = ({ name: 'profile-game-name', bio: 'profile-bio', country: 'profile-country' } as Record<string, string>)[error];
    if (field) form.current?.querySelector<HTMLElement>('#' + field)?.focus();
    else if (error && !picker) form.current?.querySelector<HTMLElement>('[role=alert]')?.focus();
  }, [error, picker]);

  const validOwner = base?.userId === ownerId;
  const draftAvatar = draft?.avatar;
  const avatar = draftAvatar?.kind === 'upload' ? draftAvatar.dataUrl : draftAvatar?.kind === 'preset' ? '/art/avatars/' + draftAvatar.id + '.svg' : draftAvatar?.kind === 'none' ? '' : draftAvatar?.kind === 'telegram' ? base?.telegramAvatarUrl : base?.avatarUrl;
  const cover = draft?.cover?.kind === 'upload' ? draft.cover.dataUrl : draft?.cover?.kind === 'none' ? '' : base?.customCoverUrl;
  const dirty = !!base && !!draft && (draft.displayName !== base.displayName || draft.bio !== base.bio || draft.countryCode !== (base.countryCode || '') || !!draft.avatar || !!draft.cover);
  const permanentIdentity = !!progression?.collectionEnabled || hasPermanentSelections(progression?.selections);
  const earnedCoverId = useRewardRenderer(progression?.enabled || permanentIdentity ? progression?.selections.coverId : null, 'cover');
  const frameId = useRewardRenderer(progression?.enabled || permanentIdentity ? progression?.selections.frameId : null, 'frame');
  const frame = catalogue?.rewards.find(reward => reward.id === frameId);
  const featured = progression?.featured[0];
  useEffect(() => {
    if (base && draft && base.userId === ownerId) cachedDraft = dirty ? { ownerId: base.userId, base, draft } : null;
  }, [base, draft, ownerId, dirty]);
  const update = (changes: Partial<Draft>) => { setDraft(value => value ? { ...value, ...changes } : value); if (error !== 'stale') setError(''); };
  const chooseAvatar = (value: ProfileAvatarChange) => {
    const unchanged = value.kind === 'none' && base?.avatarMode === 'none'
      || value.kind === 'telegram' && base?.avatarMode === 'telegram'
      || value.kind === 'preset' && base?.avatarMode === 'preset' && base.avatarUrl === '/art/avatars/' + value.id + '.svg';
    update({ avatar: unchanged ? undefined : value });
  };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>, slot: ProfileImageSlot) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || busy) return;
    const sequence = ++fileSequence.current;
    setImageBusy(true); setError('');
    try {
      const image = await readCropImage(file);
      if (!current() || sequence !== fileSequence.current) { image.close(); return; }
      setPicker(null); setCrop({ slot, image });
    } catch (failure) { if (current() && sequence === fileSequence.current) setError(imageError(failure)); }
    finally { if (current() && sequence === fileSequence.current) setImageBusy(false); }
  };

  const save = async () => {
    if (!base || !draft || !current() || busy || imageBusy || !dirty) return;
    if (draft.displayName.trim().length < 2 || draft.displayName.trim().length > 50) { setError('name'); return; }
    if (draft.bio.length > 160 || draft.bio.split(/\r?\n/).length > 3) { setError('bio'); return; }
    const fields = { expectedRevision: base.revision, displayName: draft.displayName, bio: draft.bio, countryCode: draft.countryCode || null, ...(draft.avatar ? { avatar: draft.avatar } : {}), ...(draft.cover ? { cover: draft.cover } : {}) };
    const key = JSON.stringify(fields);
    if (pending.current?.key !== key) pending.current = { key, request: { ...fields, requestId: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('') } };
    setBusy(true); setError('');
    try {
      const saved = await nakama.rpc<EditableProfile>('update_profile', pending.current.request);
      if (!current() || saved.userId !== ownerId) return;
      pending.current = null; cachedDraft = null;
      useAuthStore.setState(state => state.user?.userId === ownerId ? { user: { ...state.user, displayName: saved.displayName, photoUrl: saved.avatarUrl, bio: saved.bio, countryCode: saved.countryCode, customCoverUrl: saved.customCoverUrl, profileRevision: saved.revision } } : state);
      setBase(saved); setDraft(draftFrom(saved));
      void useProfileStore.getState().fetchProfile(ownerId);
      onClose();
    } catch (failure) {
      if (!current()) return;
      const message = failure instanceof Error ? failure.message : String(failure);
      if (/PROFILE_STALE/.test(message)) {
        setError('stale'); pending.current = null;
        try { const latest = await nakama.rpc<EditableProfile>('get_profile_editor', {}); if (current() && latest.userId === ownerId) setBase(latest); } catch { /* The draft stays editable; retry can recover the current revision. */ }
      } else setError(/Display name/i.test(message) ? 'name' : /PROFILE_BIO/.test(message) ? 'bio' : /PROFILE_COUNTRY/.test(message) ? 'country' : /PROFILE_IMAGE/.test(message) ? 'imageType' : 'save');
    } finally { if (current()) setBusy(false); }
  };

  const discard = () => { if (!base || busy) return; pending.current = null; cachedDraft = null; setDraft(draftFrom(base)); setError(''); };
  const openRewards = onOpenProgression ? () => { setPicker(null); onOpenProgression('rewards'); } : undefined;
  const identity = { name: draft?.displayName || '', avatar, bio: draft?.bio || '', countryCode: draft?.countryCode };
  const fieldError = ['name', 'bio', 'country'].includes(error);
  const mediaError = error.startsWith('image') ? error : undefined;
  return <main className="profile-editor content-scrollable" id="profile-editor-screen">
    <header className="profile-editor-header">
      <div className="profile-editor-header__inner">
        <button type="button" className="profile-editor-back" aria-label={t('common.back')} disabled={busy} onClick={onClose}><ArrowLeftIcon size={22} /></button>
        <div className="profile-editor-header__title"><h1>{t('profileEditor.title')}</h1>{dirty && validOwner && <span>{t('profileEditor.design.unsaved')}</span>}</div>
        <button type="submit" form="profile-editor-form" className="profile-editor-save" disabled={!dirty || busy || loading || imageBusy || !validOwner}><CheckIcon size={18} />{t(busy ? 'profileEditor.saving' : 'profileEditor.save')}</button>
      </div>
    </header>
    {loading || !validOwner ? <div className="profile-editor-loading" aria-busy={loading}>
      {error === 'load' ? <><p data-feedback="notice" role="alert">{t('profileEditor.errors.load')}</p><button type="button" className="profile-editor-secondary" onClick={() => { setError(''); setLoading(true); setReloadKey(value => value + 1); }}>{t('common.retry')}</button></> : <><span className="profile-editor-loading__shape" aria-hidden="true" /><p role="status">{t('common.loading')}</p></>}
    </div> : draft && base && <div className="profile-editor-body">
      <div className="profile-editor-intro"><span className="profile-editor-eyebrow">{t('profileEditor.design.identity')}</span><h2>{t('profileEditor.design.heading')}</h2><p>{t('profileEditor.design.intro')}</p></div>
      <aside className="profile-editor-cover">
        <ProfileEditorPreview identity={identity} customCover={cover} disabled={busy || imageBusy} onPhoto={() => setPicker('photo')} onCover={() => setPicker('cover')} onPreview={() => setPicker('preview')} />
        <input ref={uploadInput} className="profile-editor-file" type="file" tabIndex={-1} accept="image/jpeg,image/png,image/webp" aria-label={t('profileEditor.uploadPhoto')} onChange={event => void chooseFile(event, 'avatar')} />
        <input ref={coverInput} className="profile-editor-file" type="file" tabIndex={-1} accept="image/jpeg,image/png,image/webp" aria-label={t('profileEditor.uploadCover')} onChange={event => void chooseFile(event, 'cover')} />
        <p className="profile-editor-preview__hint"><EyeIcon size={15} />{t('profileEditor.design.previewHint')}</p>
      </aside>
      <form ref={form} id="profile-editor-form" className="profile-editor-form" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        <div className="profile-editor-section-heading"><h2>{t('profileEditor.design.details')}</h2><span>{t('profileEditor.design.publicProfile')}</span></div>
        <div className="profile-editor-fields">
          <div className="profile-editor-field"><label htmlFor="profile-game-name">{t('profileEditor.gameName')}</label><input id="profile-game-name" value={draft.displayName} maxLength={50} autoComplete="nickname" disabled={busy} onChange={event => update({ displayName: event.target.value })} aria-invalid={error === 'name' || undefined} aria-describedby={'profile-name-hint' + (error === 'name' ? ' profile-name-error' : '')} /><p className="profile-editor-help" id="profile-name-hint">{t('profileEditor.nameHint')}</p>{error === 'name' && <p id="profile-name-error" className="profile-editor-field-error" role="alert">{t('profileEditor.errors.name')}</p>}</div>
          <div className="profile-editor-field"><div className="profile-editor-field__label"><label htmlFor="profile-bio">{t('profileEditor.bio')}<span>{t('profileEditor.design.optional')}</span></label><span className="profile-editor-counter">{draft.bio.length}<span>/160</span></span></div><textarea id="profile-bio" value={draft.bio} maxLength={160} rows={3} disabled={busy} onChange={event => update({ bio: event.target.value })} placeholder={t('profileEditor.bioPlaceholder')} aria-invalid={error === 'bio' || undefined} aria-describedby={error === 'bio' ? 'profile-bio-error' : undefined} />{error === 'bio' && <p id="profile-bio-error" className="profile-editor-field-error" role="alert">{t('profileEditor.errors.bio')}</p>}</div>
          <div className="profile-editor-field"><label htmlFor="profile-country">{t('profileEditor.country')}<span>{t('profileEditor.design.optional')}</span></label><div className="profile-editor-country"><GlobeIcon size={20} /><select id="profile-country" value={draft.countryCode} disabled={busy} onChange={event => update({ countryCode: event.target.value })} aria-invalid={error === 'country' || undefined} aria-describedby={error === 'country' ? 'profile-country-error' : undefined}><option value="">{t('profileEditor.noCountry')}</option>{countries.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}</select><ChevronRightIcon size={17} /></div>{error === 'country' && <p id="profile-country-error" className="profile-editor-field-error" role="alert">{t('profileEditor.errors.country')}</p>}</div>
        </div>
        <p className="profile-editor-visibility"><EyeIcon size={16} />{t('profileEditor.publicHint')}</p>
        {(progression?.enabled || permanentIdentity) && openRewards && <section className="profile-editor-earned">
          <div className="profile-editor-section-heading"><h2>{t('profileEditor.design.earnedStyle')}</h2><SparklesIcon size={18} /></div>
          <button type="button" className="profile-editor-style" disabled={busy || imageBusy} onClick={openRewards}>
            <span className="profile-editor-style__art">{frameId ? <ProgressionPortrait name={draft.displayName} src={avatar} frameId={frameId} effect="off" /> : featured ? <AchievementMedal family={featured.family} tier={achievementTier(featured, catalogue?.achievements)} size={62} /> : <SparklesIcon size={28} />}</span>
            <span className="profile-editor-style__copy"><strong>{frame ? localized(frame.name, i18n.language) : t('profileEditor.design.styleTitle')}</strong><span>{t('profileEditor.design.styleHint')}</span></span><ChevronRightIcon size={20} />
          </button>
        </section>}
        {imageBusy && <p role="status" className="profile-editor-help">{t('profileEditor.preparing')}</p>}
        {error && error !== 'load' && !fieldError && !picker && <p data-feedback="notice" role="alert" tabIndex={-1} className="profile-editor-error">{t('profileEditor.errors.' + error)}</p>}
        <div className="profile-editor-draft" data-dirty={dirty}><p>{t(dirty ? 'profileEditor.draftHint' : 'profileEditor.design.savedHint')}</p>{dirty && <button type="button" className="profile-editor-text profile-editor-text--muted" disabled={busy || imageBusy} onClick={discard}>{t('profileEditor.discard')}</button>}</div>
      </form>
    </div>}
    {validOwner && base && picker === 'photo' && <ProfilePhotoPicker base={base} name={identity.name || t('profile.defaultPlayerName')} avatar={avatar} selection={draftAvatar} busy={imageBusy} error={mediaError} onChoose={chooseAvatar} onUpload={() => uploadInput.current?.click()} onClose={() => setPicker(null)} />}
    {validOwner && picker === 'cover' && <ProfileCoverPicker customCover={cover} earnedCoverId={earnedCoverId} pending={!!draft?.cover} busy={imageBusy} error={mediaError} onUpload={() => coverInput.current?.click()} onRemove={() => update({ cover: base?.customCoverUrl ? { kind: 'none' } : undefined })} onRewards={progression?.enabled || permanentIdentity ? openRewards : undefined} onClose={() => setPicker(null)} />}
    {validOwner && picker === 'preview' && <SocialDialog title={t('profileEditor.design.fullPreview')} variant="profile" onClose={() => setPicker(null)}><ProfileCoverPreview src={cover} earnedCoverId={earnedCoverId} identity={identity} /><p className="profile-editor-help">{t('profileEditor.design.previewHint')}</p></SocialDialog>}
    {crop && validOwner && <ProfileCropDialog image={crop.image} slot={crop.slot} identity={identity} coveredByReward={!!earnedCoverId} onCancel={() => setCrop(null)} onApply={dataUrl => { update(crop.slot === 'avatar' ? { avatar: { kind: 'upload', dataUrl } } : { cover: { kind: 'upload', dataUrl } }); setCrop(null); }} />}
  </main>;
}
