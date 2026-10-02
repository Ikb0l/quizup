import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { useAuthStore } from '../../stores/authStore';
import { useProfileStore } from '../../stores/profileStore';
import { useProgressionStore } from '../../stores/progressionStore';
import type { ProgressionSection } from '../../shared/types/progression';
import type { EditableProfile, ProfileAvatarChange, ProfileImageChange, ProfileUpdate } from '../../shared/types/profile';
import { useProfileImage } from '../../hooks/useProfileImage';
import { PlayerPortrait } from '../social/SocialUI';
import { ProfileCropDialog } from './ProfileCropDialog';
import { ProfileCoverPreview } from './ProfileCoverPreview';
import { readCropImage, type CropImage, type ProfileImageSlot } from './imageProcessing';
import { countryName, PROFILE_COUNTRIES } from './countries';
import '../../styles/profile-editor.css';

type Draft = { displayName: string; bio: string; countryCode: string; avatar?: ProfileAvatarChange; cover?: ProfileImageChange };
type CachedDraft = { ownerId: string; base: EditableProfile; draft: Draft };
let cachedDraft: CachedDraft | null = null;
useAuthStore.subscribe((state, previous) => { if (state.user?.userId !== previous.user?.userId || (previous.isAuthenticated && !state.isAuthenticated)) cachedDraft = null; });
const draftFrom = (profile: EditableProfile): Draft => ({ displayName: profile.displayName, bio: profile.bio, countryCode: profile.countryCode || '' });
const imageError = (error: unknown) => error instanceof Error && ['imageType', 'imageSize', 'imageDimensions'].includes(error.message) ? error.message : 'imageType';

export function ProfileEditor({ onClose, onOpenProgression }: { onClose: () => void; onOpenProgression?: (section: ProgressionSection) => void }) {
  const { t, i18n } = useTranslation();
  const user = useAuthStore(state => state.user);
  const countries = useMemo(() => PROFILE_COUNTRIES.map(code => ({ code, name: countryName(code, i18n.language) })).sort((a, b) => a.name.localeCompare(b.name, i18n.language)), [i18n.language]);
  const ownerId = user?.userId;
  const previous = cachedDraft?.ownerId === ownerId ? cachedDraft : null;
  const [base, setBase] = useState<EditableProfile | null>(previous?.base || null);
  const [draft, setDraft] = useState<Draft | null>(previous?.draft || null);
  const [loading, setLoading] = useState(!previous), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [imageBusy, setImageBusy] = useState(false), [crop, setCrop] = useState<{ slot: ProfileImageSlot; image: CropImage } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSequence = useRef(0), mounted = useRef(true), fileSequence = useRef(0);
  const uploadInput = useRef<HTMLInputElement>(null), coverInput = useRef<HTMLInputElement>(null);
  const pending = useRef<{ key: string; request: ProfileUpdate } | null>(null);
  const progression = useProgressionStore(state => state.ownerId === ownerId ? state.snapshot : null);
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
  useEffect(() => { if (base && draft && base.userId === ownerId) cachedDraft = { ownerId: base.userId, base, draft }; }, [base, draft, ownerId]);
  useEffect(() => () => { crop?.image.close(); }, [crop]);

  const validOwner = base?.userId === ownerId;
  const draftAvatar = draft?.avatar;
  const avatar = draftAvatar?.kind === 'upload' ? draftAvatar.dataUrl : draftAvatar?.kind === 'preset' ? '/art/avatars/' + draftAvatar.id + '.svg' : draftAvatar?.kind === 'none' ? '' : draftAvatar?.kind === 'telegram' ? base?.telegramAvatarUrl : base?.avatarUrl;
  const cover = draft?.cover?.kind === 'upload' ? draft.cover.dataUrl : draft?.cover?.kind === 'none' ? '' : base?.customCoverUrl;
  const { src: coverSrc } = useProfileImage(validOwner ? cover : undefined);
  const dirty = !!base && !!draft && (draft.displayName !== base.displayName || draft.bio !== base.bio || draft.countryCode !== (base.countryCode || '') || !!draft.avatar || !!draft.cover);
  const update = (changes: Partial<Draft>) => { setDraft(value => value ? { ...value, ...changes } : value); if (error !== 'stale') setError(''); };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>, slot: ProfileImageSlot) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || busy) return;
    const sequence = ++fileSequence.current;
    setImageBusy(true); setError('');
    try {
      const image = await readCropImage(file);
      if (!current() || sequence !== fileSequence.current) { image.close(); return; }
      setCrop({ slot, image });
    } catch (failure) { if (current() && sequence === fileSequence.current) setError(imageError(failure)); }
    finally { if (current() && sequence === fileSequence.current) setImageBusy(false); }
  };

  const save = async () => {
    if (!base || !draft || !current() || busy || !dirty) return;
    if (draft.displayName.trim().length < 2 || draft.displayName.trim().length > 50) { setError('name'); return; }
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
  return <main className="profile-editor content-scrollable" id="profile-editor-screen">
    <header className="profile-editor-header"><button type="button" className="profile-editor-back" aria-label={t('common.back')} disabled={busy} onClick={onClose}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg></button><h1>{t('profileEditor.title')}</h1><button type="button" className="profile-editor-save" disabled={!dirty || busy || loading || imageBusy || !validOwner} onClick={() => void save()}>{t(busy ? 'profileEditor.saving' : 'profileEditor.save')}</button></header>
    {loading || !validOwner ? <div className="profile-editor-body"><p role="status">{t('common.loading')}</p>{error === 'load' && <p role="alert" className="profile-editor-error">{t('profileEditor.errors.load')} <button className="profile-editor-text" onClick={() => setReloadKey(value => value + 1)}>{t('common.retry')}</button></p>}</div> : draft && base && <div className="profile-editor-body">
      <p className="profile-editor-intro">{t('profileEditor.intro')}</p>
      <section className="profile-editor-photo" aria-label={t('profileEditor.photo')}><PlayerPortrait name={draft.displayName || t('profile.defaultPlayerName')} src={avatar} /><div><h2>{t('profileEditor.photo')}</h2><div className="profile-editor-inline-actions"><button className="profile-editor-text" disabled={busy || imageBusy} onClick={() => uploadInput.current?.click()}>{t('profileEditor.uploadPhoto')}</button><button className="profile-editor-text profile-editor-text--muted" disabled={busy || !avatar} onClick={() => update({ avatar: { kind: 'none' } })}>{t('profileEditor.removePhoto')}</button></div><p className="profile-editor-help">{t('profileEditor.imageHint')}</p></div></section>
      <input ref={uploadInput} className="profile-editor-file" type="file" accept="image/jpeg,image/png,image/webp" aria-label={t('profileEditor.uploadPhoto')} onChange={event => void chooseFile(event, 'avatar')} />
      <div className="profile-editor-avatar-choices" role="group" aria-label={t('profileEditor.avatarChoices')}><button type="button" disabled={busy} aria-pressed={draftAvatar?.kind === 'none' || (!draftAvatar && base.avatarMode === 'none')} onClick={() => update({ avatar: { kind: 'none' } })}><PlayerPortrait name={draft.displayName || 'Player'} /><span>{t('profileEditor.initials')}</span></button>{base.presets.map(id => <button type="button" key={id} disabled={busy} aria-pressed={avatar === '/art/avatars/' + id + '.svg'} onClick={() => update({ avatar: { kind: 'preset', id } })}><img src={'/art/avatars/' + id + '.svg'} alt="" width="52" height="52"/><span>{t('profileEditor.presets.' + id)}</span></button>)}</div>
      {!!base.telegramAvatarUrl && <button type="button" className="profile-editor-text" disabled={busy} onClick={() => update({ avatar: { kind: 'telegram' } })}>{t('profileEditor.useTelegram')}</button>}

      <div className="profile-editor-fields"><label htmlFor="profile-game-name">{t('profileEditor.gameName')}<input id="profile-game-name" value={draft.displayName} maxLength={50} autoComplete="nickname" disabled={busy} onChange={event => update({ displayName: event.target.value })} aria-invalid={error === 'name' || undefined}/><small>{t('profileEditor.nameHint')}</small></label><label htmlFor="profile-bio"><span>{t('profileEditor.bio')}<small>{draft.bio.length}/160</small></span><textarea id="profile-bio" value={draft.bio} maxLength={160} rows={3} disabled={busy} onChange={event => update({ bio: event.target.value })} placeholder={t('profileEditor.bioPlaceholder')} aria-invalid={error === 'bio' || undefined}/><small>{t('profileEditor.publicHint')}</small></label><label htmlFor="profile-country">{t('profileEditor.country')}<select id="profile-country" value={draft.countryCode} disabled={busy} onChange={event => update({ countryCode: event.target.value })}><option value="">{t('profileEditor.noCountry')}</option>{countries.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}</select><small>{t('profileEditor.publicHint')}</small></label></div>

      <section className="profile-editor-cover"><div className="profile-editor-section-heading"><h2>{t('profileEditor.cover')}</h2><button type="button" className="profile-editor-text" disabled={busy || imageBusy} onClick={() => coverInput.current?.click()}>{t('profileEditor.uploadCover')}</button></div>{coverSrc ? <ProfileCoverPreview src={coverSrc} identity={{ name: draft.displayName, avatar, bio: draft.bio, countryCode: draft.countryCode }} /> : <div className="profile-editor-cover__empty"><p>{t('profileEditor.coverHint')}</p></div>}<input ref={coverInput} className="profile-editor-file" type="file" accept="image/jpeg,image/png,image/webp" aria-label={t('profileEditor.uploadCover')} onChange={event => void chooseFile(event, 'cover')} />{!!cover && <button type="button" className="profile-editor-text profile-editor-text--muted" disabled={busy} onClick={() => update({ cover: { kind: 'none' } })}>{t('profileEditor.removeCover')}</button>}{progression?.selections.coverId && <p className="profile-editor-help">{t('profileEditor.earnedCoverHint')}</p>}</section>

      {progression?.enabled && onOpenProgression && <section className="profile-editor-earned"><div><h2>{t('profileEditor.earnedIdentity')}</h2><p>{t('profileEditor.earnedHint')}</p></div><button type="button" className="profile-editor-text" disabled={busy || imageBusy} onClick={() => onOpenProgression('rewards')}>{t('profileEditor.customize')}</button></section>}
      {imageBusy && <p role="status" className="profile-editor-help">{t('profileEditor.preparing')}</p>}
      {error && error !== 'load' && <p role="alert" className="profile-editor-error">{t('profileEditor.errors.' + error)}</p>}
      {dirty && <div className="profile-editor-draft"><p>{t('profileEditor.draftHint')}</p><button type="button" className="profile-editor-text profile-editor-text--muted" disabled={busy} onClick={discard}>{t('profileEditor.discard')}</button></div>}
    </div>}
    {crop && validOwner && <ProfileCropDialog image={crop.image} slot={crop.slot} identity={{ name: draft?.displayName || '', avatar, bio: draft?.bio || '', countryCode: draft?.countryCode }} onCancel={() => setCrop(null)} onApply={dataUrl => { update(crop.slot === 'avatar' ? { avatar: { kind: 'upload', dataUrl } } : { cover: { kind: 'upload', dataUrl } }); setCrop(null); }} />}
  </main>;
}
