import { getErrorMessage } from '../../lib/errors';
import { useEffect, useRef, useState } from 'react';
import type { AnnouncementImage, AnnouncementLanguage } from '../../../../lib/announcements';
import { announcementText } from '../../../../lib/announcements';
import { Button } from '../../components/ui';
import Modal from '../../components/Modal';
import { readCropImage, type CropImage } from '../questions/imageProcessing';
import { readAnnouncementImage, uploadAnnouncementImage } from './api';
import { paintAnnouncementCrop, prepareAnnouncementCrop, type AnnouncementCrop } from './media';

export function AdminAnnouncementImage({ image, language }: { image: AnnouncementImage; language: AnnouncementLanguage }) {
  const [loaded, setLoaded] = useState({ id: '', src: '' });
  useEffect(() => {
    let live = true;
    void readAnnouncementImage(image.id).then(result => { if (live && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl) && result.dataUrl.length <= 131100) setLoaded({ id: image.id, src: result.dataUrl }); }).catch(() => {});
    return () => { live = false; };
  }, [image.id]);
  return loaded.src && loaded.id === image.id ? <img src={loaded.src} alt={announcementText(image.alt, language)} /> : <div className="announcement-image-placeholder" role="img" aria-label={announcementText(image.alt, language)} />;
}
const centered = { zoom: 1, x: .5, y: .5 };
export function AnnouncementMedia({ value, onChange, disabled }: { value: AnnouncementImage[]; onChange: (images: AnnouncementImage[]) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<CropImage | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [crop, setCrop] = useState<AnnouncementCrop>(centered);
  const [error, setError] = useState('');
  useEffect(() => () => { source.current?.close(); }, []);
  useEffect(() => { if (open && canvas.current && source.current) paintAnnouncementCrop(canvas.current, source.current, crop, 640); }, [open, crop]);
  const choose = async (file: File) => {
    setError(''); setBusy(true);
    try { source.current?.close(); source.current = await readCropImage(file); setCrop(centered); setOpen(true); }
    catch (cause) { setError(({ imageSize: 'Choose an image under 8 MB.', imageType: 'Choose a JPEG, PNG or WebP image.', imageDimensions: 'Choose an image under 20 megapixels.' } as Record<string, string>)[String(cause instanceof Error ? cause.message : cause)] || 'Could not prepare this image. Try another.'); }
    finally { setBusy(false); }
  };
  const upload = async () => {
    if (!source.current) return;
    setBusy(true); setError('');
    try {
      const result = await uploadAnnouncementImage(prepareAnnouncementCrop(source.current, crop));
      if (value.some(image => image.id === result.image.id)) throw new Error('This image is already in your gallery. Choose another image or a different crop.');
      onChange([...value, { id: result.image.id, alt: { en: '', uz: '' } }]);
      source.current.close(); source.current = null; setOpen(false);
    } catch (cause) { setError(getErrorMessage(cause, 'Upload failed. Try again.')); }
    finally { setBusy(false); }
  };
  return <div className="announcement-editor-media">
    <p className="announcement-help">Optional cover and gallery · up to 4 images. Crop once; uploads are compressed and photo metadata is removed.</p>
    {value.map((image, index) => <div className="announcement-media-row" key={`${image.id}-${index}`}><AdminAnnouncementImage image={image} language="en" /><div>
      <strong>{index ? `Gallery image ${index + 1}` : 'Cover image'}</strong>
      {(['en', 'uz'] as const).map(language => <label key={language}>Image description · {language.toUpperCase()}<input maxLength={300} disabled={disabled} value={image.alt[language]} onChange={event => onChange(value.map((item, i) => i === index ? { ...item, alt: { ...item.alt, [language]: event.target.value } } : item))} /></label>)}
      <div className="announcement-inline-actions">{index > 0 && <button type="button" disabled={disabled} onClick={() => { const next = [...value]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; onChange(next); }}>Move earlier</button>}<button type="button" disabled={disabled} onClick={() => onChange(value.filter((_, i) => i !== index))}>Remove from draft</button></div>
    </div></div>)}
    <input type="file" ref={input} className="sr-only" accept="image/jpeg,image/png,image/webp" aria-label="Upload announcement image" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void choose(file); }} disabled={disabled || busy} />
    {value.length < 4 && <Button variant="secondary" type="button" disabled={disabled || busy} onClick={() => input.current?.click()}>{busy && !open ? 'Preparing…' : 'Upload image'}</Button>}
    {error && !open && <p data-feedback="notice" role="alert" className="announcement-error">{error}</p>}
    <Modal open={open} ariaLabel="Crop announcement image" onClose={() => { if (!busy) { setOpen(false); source.current?.close(); source.current = null; } }} className="max-w-2xl"><div className="announcement-crop-dialog">
      <h2>Frame your announcement</h2><p>Use the controls to choose a wide crop.</p><canvas ref={canvas} aria-label="Announcement crop preview" />
      <fieldset disabled={busy}>{(['zoom', 'x', 'y'] as const).map(key => <label key={key}>{key === 'zoom' ? 'Zoom' : key === 'x' ? 'Horizontal' : 'Vertical'}<input type="range" min={key === 'zoom' ? 1 : 0} max={key === 'zoom' ? 3 : 1} step=".01" value={crop[key]} onChange={event => setCrop({ ...crop, [key]: Number(event.target.value) })} /></label>)}</fieldset>
      {error && <p data-feedback="notice" role="alert" className="announcement-error">{error}</p>}<footer><Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => void upload()}>{busy ? 'Uploading…' : 'Use image'}</Button></footer>
    </div></Modal>
  </div>;
}
