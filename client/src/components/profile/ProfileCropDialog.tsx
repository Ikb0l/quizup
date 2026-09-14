import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SocialDialog } from '../social/SocialUI';
import { drawProfileCrop, exportProfileCrop, type CropImage, type ProfileImageSlot } from './imageProcessing';

export function ProfileCropDialog({ image, slot, onCancel, onApply }: { image: CropImage; slot: ProfileImageSlot; onCancel: () => void; onApply: (dataUrl: string) => void }) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [zoom, setZoom] = useState(1), [panX, setPanX] = useState(0), [panY, setPanY] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => { if (canvas.current) drawProfileCrop(canvas.current, image, zoom, panX, panY); }, [image, zoom, panX, panY]);
  return <SocialDialog title={t(slot === 'avatar' ? 'profileEditor.cropPhoto' : 'profileEditor.cropCover')} onClose={onCancel} footer={<div className="profile-editor-dialog-actions"><button className="profile-editor-secondary" onClick={onCancel}>{t('common.cancel')}</button><button className="profile-editor-primary" onClick={() => { try { onApply(exportProfileCrop(image, slot, zoom, panX, panY)); } catch (failure) { setError(failure instanceof Error ? failure.message : 'imageType'); } }}>{t('profileEditor.useImage')}</button></div>}>
    <div className={'profile-crop profile-crop--' + slot}><canvas ref={canvas} width={slot === 'avatar' ? 320 : 660} height={slot === 'avatar' ? 320 : 220} aria-label={t('profileEditor.cropPreview')}
      onPointerDown={event => { pointer.current = { x: event.clientX, y: event.clientY, panX, panY }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => { const start = pointer.current; if (!start) return; const bounds = event.currentTarget.getBoundingClientRect(); setPanX(Math.max(-1, Math.min(1, start.panX + (event.clientX - start.x) / bounds.width * 2))); setPanY(Math.max(-1, Math.min(1, start.panY + (event.clientY - start.y) / bounds.height * 2))); }}
      onPointerUp={() => { pointer.current = null; }} onPointerCancel={() => { pointer.current = null; }} />{slot === 'avatar' && <div className="profile-crop__circle" aria-hidden="true" />}</div>
    <p className="profile-editor-help">{t('profileEditor.cropHint')}</p>
    <div className="profile-crop-controls"><label>{t('profileEditor.zoom')}<input type="range" min="1" max="3" step=".01" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label><label>{t('profileEditor.horizontal')}<input type="range" min="-1" max="1" step=".01" value={panX} onChange={event => setPanX(Number(event.target.value))} /></label><label>{t('profileEditor.vertical')}<input type="range" min="-1" max="1" step=".01" value={panY} onChange={event => setPanY(Number(event.target.value))} /></label></div>
    {error && <p role="alert" className="profile-editor-error">{t('profileEditor.errors.' + error)}</p>}
  </SocialDialog>;
}
