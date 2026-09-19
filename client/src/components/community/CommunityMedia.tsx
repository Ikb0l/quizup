import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useCommunityImage } from '../../hooks/useCommunityImage';
import type { CommunityImage } from '../../shared/types/community';

export function CommunityIcon({ name }: { name: 'heart' | 'comment' | 'bookmark' | 'spark' | 'image' | 'plus' | 'close' | 'arrow' }) {
  const paths = { heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z', comment: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-2 2v-9.5A8.5 8.5 0 1 1 21 11.5Z', bookmark: 'M6 3h12v18l-6-4-6 4V3Z', spark: 'm12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6L12 3Z', image: 'M3 3h18v18H3V3Zm0 14 6-6 4 4 3-3 5 5M16 7h.01', plus: 'M12 5v14M5 12h14', close: 'm6 6 12 12M6 18 18 6', arrow: 'm9 5 7 7-7 7' };
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
function MediaImage({ image, full = false, onOpen }: { image: CommunityImage; full?: boolean; onOpen?: () => void }) {
  const { t } = useTranslation(); const ref = useRef<HTMLDivElement>(null); const [visible, setVisible] = useState(full || typeof IntersectionObserver === 'undefined');
  const media = useCommunityImage(image.id, visible); const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (visible || !ref.current) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: '300px' });
    observer.observe(ref.current); return () => observer.disconnect();
  }, [visible]);
  return <div ref={ref} className={'community-media-frame' + (full ? ' community-media-frame--full' : '')}>
    {media.src && !broken ? <button type="button" tabIndex={full ? -1 : 0} aria-label={t('community.openPhoto')} onClick={onOpen}><img src={media.src} alt={image.alt || t('community.photo')} width={image.width} height={image.height} decoding="async" onError={() => setBroken(true)} /></button> : media.error || broken ? <div className="community-media-error"><CommunityIcon name="image" /><span>{t('community.photoUnavailable')}</span><button type="button" onClick={() => { setBroken(false); media.retry(); }}>{t('common.retry')}</button></div> : <div className="community-media-skeleton" role="status" aria-label={t('community.photoLoading')}><CommunityIcon name="image" /></div>}
  </div>;
}
export function CommunityGallery({ images }: { images: CommunityImage[] }) {
  const { t } = useTranslation(); const [index, setIndex] = useState<number | null>(null); const dialog = useRef<HTMLDialogElement>(null);
  const selected = index === null ? undefined : images[index];
  const open = !!selected;
  useEffect(() => {
    if (!open) return;
    const prior = document.activeElement as HTMLElement | null; const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); prior?.focus({ preventScroll: true }); };
  }, [open]);
  if (!images.length) return null;
  return <><div className="community-gallery" aria-label={t('community.photos')} style={{ '--community-media-ratio': Math.max(.8, Math.min(1.91, images[0].width / images[0].height)) } as CSSProperties}>
    {images.map((image, position) => <div className="community-gallery-slide" key={image.id}><MediaImage image={image} onOpen={() => setIndex(position)} />{images.length > 1 && <span className="community-photo-position">{position + 1} / {images.length}</span>}</div>)}
  </div>{images.length > 1 && <p className="community-swipe-hint">{t('community.swipePhotos', { count: images.length })}</p>}
    {index !== null && selected && createPortal(<dialog ref={dialog} className="community-lightbox" aria-label={t('community.photos')} onCancel={() => setIndex(null)} onClick={e => { if (e.target === e.currentTarget) setIndex(null); }} onKeyDown={e => { if (e.key === 'ArrowRight') { e.preventDefault(); setIndex((index + 1) % images.length); } if (e.key === 'ArrowLeft') { e.preventDefault(); setIndex((index + images.length - 1) % images.length); } }}>
      <button type="button" autoFocus className="community-lightbox-close" aria-label={t('community.closePhoto')} onClick={() => setIndex(null)}><CommunityIcon name="close" /></button>
      <MediaImage key={selected.id} image={selected} full />
      {selected.alt && <p>{selected.alt}</p>}
      {images.length > 1 && <div className="community-lightbox-nav"><button type="button" aria-label={t('community.previousPhoto')} onClick={() => setIndex((index + images.length - 1) % images.length)}>←</button><span>{index + 1} / {images.length}</span><button type="button" aria-label={t('community.nextPhoto')} onClick={() => setIndex((index + 1) % images.length)}>→</button></div>}
    </dialog>, document.body)}
  </>;
}
