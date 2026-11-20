import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { announcementBlocks, announcementPreviewText, announcementSummary, announcementText, type AnnouncementAction, type AnnouncementImage, type AnnouncementLanguage, type PlayerAnnouncement } from '../../../../lib/announcements';
import '../../../../lib/announcements.css';
import './announcements.css';
import { useAuthStore } from '../../stores/authStore';
import { loadStoredMatch, useGameStore } from '../../stores/gameStore';
import { useTournamentStore } from '../../stores/tournamentStore';
import { SocialDialog } from '../social/SocialUI';
import { announcementCopy } from './copy';

import { readAnnouncements, interactAnnouncement } from './api';
import { useAnnouncementLanguage } from './useAnnouncementLanguage';
import { loadAnnouncementImage } from './imageCache';
import { startAnnouncementRefresh } from './refresh';

export function AnnouncementFormattedText({ body }: { body: string }) {
  return <div className="announcement-copy">{announcementBlocks(body).map((block, index) => {
    const lines = block.lines.map((line, i) => {
      const content = line.map((part, j) => part.kind === 'strong' ? <strong key={j}>{part.text}</strong> : part.kind === 'em' ? <em key={j}>{part.text}</em> : part.text);
      return block.list ? <li key={i}>{content}</li> : <p key={i}>{content}</p>;
    });
    return block.list ? <ul key={index}>{lines}</ul> : <div key={index}>{lines}</div>;
  })}</div>;
}
export function AnnouncementPicture({ image, language, compact = false }: { image: AnnouncementImage; language: AnnouncementLanguage; compact?: boolean }) {
  const [url, setUrl] = useState('');
  const [imageOwner, setImageOwner] = useState('');
  const [error, setError] = useState(false);
  const userId = useAuthStore(state => state.user?.userId);
  useEffect(() => {
    let live = true;
    void loadAnnouncementImage(image.id).then(dataUrl => {
      if (live) { setUrl(dataUrl); setImageOwner((userId || '') + image.id); }
    }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [image.id, userId]);
  return url && imageOwner === (userId || '') + image.id ? <img src={url} alt={compact ? '' : announcementText(image.alt, language)} decoding="async" /> : <div className="announcement-image-placeholder" role={compact ? undefined : 'img'} aria-label={compact ? undefined : announcementText(image.alt, language)}>{error && !compact && <span>{announcementCopy[language].imageError}</span>}</div>;
}

export function AnnouncementDetail({ id, onAction, onUnavailable, compact = false }: { id: string; onAction: (action: AnnouncementAction) => void; onUnavailable?: () => void; compact?: boolean }) {
  const { language, copy } = useAnnouncementLanguage();
  const userId = useAuthStore(state => state.user?.userId);
  const [item, setItem] = useState<PlayerAnnouncement | null>(null);
  const [itemOwner, setItemOwner] = useState('');
  const context = (userId || '') + id;
  const currentContext = useRef(context); useLayoutEffect(() => { currentContext.current = context; }, [context]);
  const mounted = useRef(true);
  const [error, setError] = useState('');
  const [expiredAt, setExpiredAt] = useState<string | null>(null);
  const unavailableCallback = useRef(onUnavailable);
  useLayoutEffect(() => { unavailableCallback.current = onUnavailable; }, [onUnavailable]);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<'actionError' | 'actionUnavailable' | 'actionChanged' | ''>('');
  useEffect(() => {
    let live = true, viewed = false;
    mounted.current = true;
    const refresher = startAnnouncementRefresh(async () => {
      try {
        const result = await readAnnouncements('detail', id);
        if (!live) return;
        const current = result.items[0];
        if (!current) throw new Error('ANNOUNCEMENT_UNAVAILABLE');
        setItem(current); setItemOwner(context); setError('');
        if (current.expired) unavailableCallback.current?.();
        if (!viewed) { viewed = true; void interactAnnouncement(id, 'view').catch(() => {}); }
      } catch (cause) {
        if (!live) return;
        if (String(cause).includes('ANNOUNCEMENT_UNAVAILABLE')) {
          setItem(null); setError('unavailable'); unavailableCallback.current?.();
        } else setError(current => current === 'unavailable' ? current : 'loadError');
      }
    });
    return () => { live = false; mounted.current = false; refresher.stop(); };
  }, [id, retry, userId, context]);
  const expiry = itemOwner === context ? item?.document.endsAt : null;
  useEffect(() => {
    if (!expiry) return;
    let timer: number;
    const check = () => {
      const remaining = Date.parse(expiry) - Date.now();
      if (remaining <= 0) { setExpiredAt(expiry); unavailableCallback.current?.(); }
      else timer = window.setTimeout(check, Math.min(2147483647, remaining));
    };
    timer = window.setTimeout(check, Math.max(0, Math.min(2147483647, Date.parse(expiry) - Date.now())));
    return () => window.clearTimeout(timer);
  }, [expiry]);
  if (error === 'unavailable' || error && (!item || itemOwner !== context)) return <div className="announcement-state" data-feedback="notice" role="alert"><p>{error === 'unavailable' ? copy.unavailable : copy.loadError}</p><button onClick={() => setRetry(value => value + 1)}>{copy.retry}</button></div>;
  if (!item || itemOwner !== context) return <p role="status" className="announcement-state">{copy.loading}</p>;
  const doc = item.document;
  const body = announcementText(doc.body, language);
  const preview = compact ? announcementPreviewText(body) : null;
  const act = async (index: number) => {
    if (busy) return;
    setBusy(true); setActionError('');
    try {
      const result = await interactAnnouncement(item.id, 'click', index);
      if (mounted.current && currentContext.current === context) {
        const displayed = doc.actions[index];
        if (!result.action) {
          setActionError('actionUnavailable');
          setRetry(value => value + 1);
        } else if (result.action.kind !== displayed.kind || result.action.target !== displayed.target) {
          // An editor may have changed this button since the player read it.
          // Refresh its label and destination before asking for another click.
          setActionError('actionChanged');
          setRetry(value => value + 1);
        } else onAction(result.action);
      }
    } catch (cause) {
      if (mounted.current && currentContext.current === context) {
        if (String(cause).includes('ANNOUNCEMENT_UNAVAILABLE')) { setItem(null); setError('unavailable'); unavailableCallback.current?.(); }
        else setActionError(String(cause).includes('UNAVAILABLE') ? 'actionUnavailable' : 'actionError');
      }
    } finally { if (mounted.current && currentContext.current === context) setBusy(false); }
  };
  return <article className="announcement-detail">
    <span className="announcement-purpose announcement-kicker"><span className="announcement-emblem" aria-hidden="true" />{copy[doc.purpose]}<span className="announcement-meta announcement-date"><time dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleDateString(language === 'uz' ? 'uz-UZ' : 'en-GB', { day: 'numeric', month: language === 'uz' ? 'numeric' : 'short', year: 'numeric' })}</time></span></span>
    <h1 className="announcement-detail__title">{announcementText(doc.title, language)}</h1>
    {doc.images.length > 0 && <><div className="announcement-detail__gallery" aria-label={copy.gallery} tabIndex={doc.images.length > 1 ? 0 : undefined}>{doc.images.map(image => <figure key={image.id}><AnnouncementPicture image={image} language={language} /></figure>)}</div>{doc.images.length > 1 && <p className="announcement-gallery-count">{copy.gallery} · {doc.images.length}</p>}</>}
    {preview ? <details className="announcement-reading"><summary><span className="announcement-teaser">{preview}</span><span className="announcement-reading-toggle"><span className="announcement-read-more">{copy.readMore}</span><span className="announcement-read-less">{copy.readLess}</span><span aria-hidden="true">⌄</span></span></summary><AnnouncementFormattedText body={body} /></details> : <AnnouncementFormattedText body={body} />}
    {item.expired || !!expiry && expiredAt === expiry ? <p className="announcement-meta">{copy.expired}</p> : doc.actions.length > 0 && <div className="announcement-actions">{doc.actions.map((action, index) => <button disabled={busy} key={index} onClick={() => void act(index)}>{announcementText(action.label, language)} <span aria-hidden="true">→</span></button>)}</div>}
    {error === 'loadError' && <p className="announcement-meta" role="status">{copy.loadError}</p>}
    {actionError && <p data-feedback="notice" role="alert" className="announcement-meta">{copy[actionError]}</p>}
  </article>;
}

const popupShownForUser = new Set<string>();
type AnnouncementHomeProps = { allowPopup?: boolean; onAction: (action: AnnouncementAction) => void; onOpenAll?: () => void };
export function AnnouncementHome(props: AnnouncementHomeProps) {
  const userId = useAuthStore(state => state.user?.userId);
  return <OwnedAnnouncementHome key={userId} {...props} />;
}
function OwnedAnnouncementHome({ allowPopup = false, onAction, onOpenAll }: AnnouncementHomeProps) {
  const { language, copy } = useAnnouncementLanguage();
  const userId = useAuthStore(state => state.user?.userId);
  const gameplay = useGameStore(useShallow(state => ({ phase: state.phase, matchId: state.matchId, matchmakingRequested: state.matchmakingRequested, matchJoinInProgress: state.matchJoinInProgress })));
  const readyCheck = useTournamentStore(state => state.readyCheck);
  const safe = allowPopup && !readyCheck && gameplay.phase === 'idle' && !gameplay.matchId && !gameplay.matchmakingRequested && !gameplay.matchJoinInProgress;
  const safeRef = useRef(safe); useLayoutEffect(() => { safeRef.current = safe; }, [safe]);
  const [items, setItems] = useState<PlayerAnnouncement[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [autoOpened, setAutoOpened] = useState(false);
  const safetyKey = `${safe}:${gameplay.phase}`;
  const [observedSafety, setObservedSafety] = useState(safetyKey);
  if (observedSafety !== safetyKey) {
    setObservedSafety(safetyKey);
    if (selected && (!safe && autoOpened || gameplay.phase !== 'idle')) setSelected(null);
  }
  const [dismissError, setDismissError] = useState(false);
  const [owner, setOwner] = useState<string | undefined>();
  const [now, setNow] = useState(Date.now);
  const homeContext = useRef(userId); useLayoutEffect(() => { homeContext.current = userId; }, [userId]);
  const homeMounted = useRef(true);
  useEffect(() => {
    let live = true;
    homeMounted.current = true;
    const refresher = startAnnouncementRefresh(async () => {
      setNow(Date.now());
      if (!userId) return;
      try {
        const result = await readAnnouncements('home');
        if (!live) return;
        setItems(result.items); setOwner(userId);
      } catch { /* Existing Home remains usable when announcements are offline. */ }
    });
    return () => { live = false; homeMounted.current = false; refresher.stop(); };
  }, [userId]);
  const visibleItems = owner === userId ? items.filter(item => !item.document.endsAt || Date.parse(item.document.endsAt) > now) : [];
  // The empty Home hides the dialog below. Forget that selection as well so
  // a later publication cannot reopen an old popup behind the player's back.
  if (selected && !visibleItems.length) setSelected(null);
  const candidate = visibleItems.find(item => item.document.popup && !item.popupAt && !item.viewedAt && !item.dismissedAt);
  useEffect(() => {
    if (!safe || !candidate || !userId || selected || popupShownForUser.has(userId)) return;
    let live = true;
    const timer = window.setTimeout(() => {
      if (document.hidden || !safeRef.current || popupShownForUser.has(userId) || loadStoredMatch(userId) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      void interactAnnouncement(candidate.id, 'popup').then(result => {
        if (live && safeRef.current && !loadStoredMatch(userId) && !document.querySelector('[role="dialog"][aria-modal="true"]') && result.claimed) { popupShownForUser.add(userId); setAutoOpened(true); setSelected(candidate.id); }
      }).catch(() => { /* A popup is optional; the notice remains available. */ });
    }, 1800);
    return () => { live = false; window.clearTimeout(timer); };
  }, [candidate, safe, selected, userId]);
  useEffect(() => {
    if (!selected || !autoOpened) return;
    const observer = new MutationObserver(() => {
      if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) setSelected(null);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [selected, autoOpened]);
  if (!visibleItems.length) return null;
  const item = visibleItems[0];
  const dismiss = async () => {
    setDismissError(false);
    try { await interactAnnouncement(item.id, 'dismiss'); if (homeMounted.current && homeContext.current === userId) setItems(current => current.filter(entry => entry.id !== item.id)); }
    catch { if (homeMounted.current && homeContext.current === userId) setDismissError(true); }
  };
  return <section className="announcement-home" aria-label={copy.title}>
    <div className="announcement-home__heading"><span className="announcement-purpose">{copy[item.document.purpose]}</span>{onOpenAll && <button onClick={onOpenAll}>{copy.all} <span aria-hidden="true">→</span></button>}</div>
    <button className="announcement-home__notice" onClick={() => { setAutoOpened(false); setSelected(item.id); }}>
      <span><strong>{announcementText(item.document.title, language)}</strong><span>{announcementSummary(announcementText(item.document.body, language))}</span><b>{copy.read} <span aria-hidden="true">→</span></b></span>
      {item.document.images[0] && <span className="announcement-home__image"><AnnouncementPicture image={item.document.images[0]} language={language} compact /></span>}
    </button>
    <button className="announcement-home__dismiss" onClick={() => void dismiss()}>{copy.dismiss}</button>
    {dismissError && <p data-feedback="notice" role="alert" className="announcement-meta">{copy.loadError}</p>}
    {selected && <SocialDialog variant="announcement" title={copy.title} onClose={() => { setSelected(null); setItems(current => current.map(entry => entry.id === selected ? { ...entry, viewedAt: new Date().toISOString() } : entry)); }}><AnnouncementDetail compact id={selected} onUnavailable={() => { setSelected(null); setItems(current => current.filter(item => item.id !== selected)); }} onAction={action => { setSelected(null); onAction(action); }} /></SocialDialog>}
  </section>;
}
