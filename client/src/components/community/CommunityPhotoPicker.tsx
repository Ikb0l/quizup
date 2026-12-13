import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { useAuthStore } from '../../stores/authStore';
import { useCommunityImage } from '../../hooks/useCommunityImage';
import { prepareCommunityImage } from '../../lib/community-images';
import { communityErrorText } from '../../lib/player-feedback';
import type { CommunityImage } from '../../shared/types/community';
import { CommunityIcon } from './CommunityMedia';

type Upload = { requestId: string; file: File; dataUrl?: string; error?: string };
export function CommunityPhotoPicker({ images, onChange, disabled, onPending }: { images: CommunityImage[]; onChange: (images: CommunityImage[]) => void; disabled: boolean; onPending: (value: boolean) => void }) {
  const { t } = useTranslation(); const input = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<Upload[]>([]); const [running, setRunning] = useState(false); const [error, setError] = useState('');
  const mounted = useRef(true); const owner = useRef(useAuthStore.getState().user?.userId); const latest = useRef(images); latest.current = images;
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const order = useRef<string[]>([]);
  const processing = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onPending(uploads.length > 0 || running); }, [uploads.length, running, onPending]);
  const valid = () => mounted.current && useAuthStore.getState().isAuthenticated && owner.current === useAuthStore.getState().user?.userId;
  async function upload(items: Upload[]) {
    if (processing.current || !valid()) return;
    processing.current = true; setRunning(true);
    for (const item of items) {
      if (!valid()) break;
      try {
        setUploadingId(item.requestId);
        item.dataUrl ||= await prepareCommunityImage(item.file);
        if (!valid()) break;
        const result = await nakama.uploadCommunityImage({ requestId: item.requestId, dataUrl: item.dataUrl });
        if (!valid()) break;
        // Retrying a failed middle upload must preserve the original selection order.
        const position = order.current.indexOf(item.requestId);
        if (position !== -1) order.current[position] = result.image.id;
        latest.current = [...latest.current, result.image].sort((a, b) => order.current.indexOf(a.id) - order.current.indexOf(b.id));
        onChange(latest.current);
        setUploads(current => current.filter(candidate => candidate.requestId !== item.requestId));
      } catch (reason) {
        if (!valid()) break;
        const message = String((reason as Error)?.message || reason);
        const code = ['imageType', 'imageSize', 'imageDimensions'].includes(message) ? message : message.match(/COMMUNITY_[A-Z_]+(?::\d+)?/)?.[0] || 'uploadFailed';
        setUploads(current => current.map(candidate => candidate.requestId === item.requestId ? { ...item, error: code } : candidate));
      }
    }
    processing.current = false; if (valid()) { setRunning(false); setUploadingId(null); }
  }
  return <div className="community-photo-picker">
    <input ref={input} className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label={t('community.addPhotos')} disabled={disabled || running || images.length + uploads.length >= 4} onChange={event => {
      const files = Array.from(event.target.files || []); event.target.value = '';
      const room = 4 - latest.current.length - uploads.length;
      if (files.length > room) { setError('photoLimit'); return; }
      setError(''); const selected = files.map(file => ({ file, requestId: crypto.randomUUID() }));
      const existing = new Set([...latest.current.map(image => image.id), ...uploads.map(item => item.requestId)]);
      order.current = [...order.current.filter(id => existing.has(id)), ...selected.map(item => item.requestId)];
      setUploads(current => [...current, ...selected]); void upload(selected);
    }} />
    <div className="community-photo-picker-head"><button type="button" className="community-add-photos" disabled={disabled || running || images.length + uploads.length >= 4} onClick={() => input.current?.click()}><CommunityIcon name="image" />{t('community.addPhotos')}</button><span>{images.length + uploads.length}/4</span></div>
    {!images.length && !uploads.length && <p className="community-muted">{t('community.photosHint')}</p>}
    {error && <p data-feedback="notice" role="alert" className="community-upload-error">{t('community.' + error)}</p>}
    <div className="community-photo-edits">{images.map((image, index) => <PhotoEdit key={image.id} image={image} index={index} disabled={disabled || running} onAlt={alt => onChange(latest.current.map(item => item.id === image.id ? { ...item, alt } : item))} onRemove={() => onChange(latest.current.filter(item => item.id !== image.id))} />)}</div>
    {uploads.map(item => {
      const active = item.requestId === uploadingId;
      const message = active ? t('community.uploadingPhoto') : item.error?.startsWith('COMMUNITY_')
        ? communityErrorText(t, item.error, 'community.uploadFailed')
        : t('community.' + (item.error || 'waitingPhoto'));
      const replace = item.error && ['imageType', 'imageSize', 'imageDimensions', 'COMMUNITY_IMAGE_INVALID'].includes(item.error);
      return <div key={item.requestId} className="community-upload-row">
        {active ? <progress aria-label={item.file.name} /> : <CommunityIcon name="image" />}
        <span>{item.file.name}<small role={!active && item.error ? 'alert' : 'status'}>{message}</small></span>
        {item.error && <>
          {!replace && <button type="button" disabled={running || disabled} onClick={() => void upload([item])}>{t('common.retry')}</button>}
          <button type="button" disabled={running || disabled} aria-label={t('community.removePhoto')} onClick={() => setUploads(current => current.filter(candidate => candidate.requestId !== item.requestId))}><CommunityIcon name="close" /></button>
        </>}
      </div>;
    })}
  </div>;
}
function PhotoEdit({ image, index, disabled, onAlt, onRemove }: { image: CommunityImage; index: number; disabled: boolean; onAlt: (alt: string) => void; onRemove: () => void }) {
  const { t } = useTranslation(); const media = useCommunityImage(image.id);
  return <div className="community-photo-edit"><div className="community-photo-preview">{media.src ? <img src={media.src} alt={image.alt || t('community.photo')} /> : <CommunityIcon name="image" />}<button type="button" disabled={disabled} aria-label={t('community.removePhotoNumber', { number: index + 1 })} onClick={onRemove}><CommunityIcon name="close" /></button></div><label>{t('community.photoDescription', { number: index + 1 })}<input value={image.alt} disabled={disabled} maxLength={300} placeholder={t('community.photoDescriptionHint')} onChange={event => onAlt(event.target.value)} /></label>{media.error && <p className="community-upload-error">{t('community.photoReattach')}</p>}</div>;
}
