import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { nakama } from '../../shared/lib/nakama';
import type { QuestionImage as ImageDescriptor } from '../../shared/types/game';

// Immutable question assets contain no user data or answers. Bound the cache,
// share concurrent reads, and evict failures so an explicit retry can recover.
const images = new Map<string, Promise<string>>();
function load(id: string) {
  let pending = images.get(id);
  if (!pending) {
    pending = nakama.rpc<{ dataUrl: string }>('question_image', { operation: 'read', id }).then(result => {
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(result.dataUrl) || result.dataUrl.length > 131100) throw new Error('Invalid image');
      return result.dataUrl;
    }).catch(error => { images.delete(id); throw error; });
    images.set(id, pending);
    if (images.size > 24) images.delete(images.keys().next().value!);
  }
  return pending;
}

export function QuestionImage({ image }: { image: ImageDescriptor }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ id: string; src?: string; error?: boolean }>({ id: '' });
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let current = true;
    void load(image.id).then(src => { if (current) setResult({ id: image.id, src }); }, () => { if (current) setResult({ id: image.id, error: true }); });
    return () => { current = false; };
  }, [image.id, attempt]);
  useEffect(() => { if (expanded) dialog.current?.showModal(); }, [expanded]);
  const src = result.id === image.id ? result.src : undefined;
  const error = result.id === image.id && result.error;
  const close = () => { dialog.current?.close(); setExpanded(false); trigger.current?.focus(); };
  return <figure className="question-image" style={{ '--question-image-ratio': `${image.width} / ${image.height}` } as React.CSSProperties}>
    {src ? <button type="button" ref={trigger} className="question-image__open" aria-label={t('questionImage.expand')} onClick={() => setExpanded(true)}>
      <img src={src} alt={image.alt} width={image.width} height={image.height} decoding="async" onError={() => { images.delete(image.id); setResult({ id: image.id, error: true }); }} />
      <span className="question-image__expand" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" /></svg></span>
    </button> : <div className="question-image__placeholder" role="status">
      <span>{error ? t('questionImage.unavailable') : t('questionImage.loading')}</span>
      {error && <><span className="question-image__description">{image.alt}</span><button type="button" onClick={() => { setResult({ id: '' }); setAttempt(value => value + 1); }}>{t('questionImage.retry')}</button></>}
    </div>}
    {expanded && src && createPortal(<dialog ref={dialog} className="question-image-dialog" onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <button type="button" autoFocus onClick={close} aria-label={t('questionImage.close')}>×</button>
      <img src={src} alt={image.alt} width={image.width} height={image.height} />
      <p>{t('questionImage.timerContinues')}</p>
    </dialog>, document.body)}
  </figure>;
}
