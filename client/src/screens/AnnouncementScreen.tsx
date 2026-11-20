import { useEffect, useRef, useState } from 'react';
import { announcementSummary, announcementText, type AnnouncementAction, type PlayerAnnouncement } from '../../../lib/announcements';
import { AnnouncementDetail } from '../components/announcements/Announcements';
import { readAnnouncements, refreshAnnouncementItems } from '../components/announcements/api';
import { useAnnouncementLanguage } from '../components/announcements/useAnnouncementLanguage';
import { startAnnouncementRefresh } from '../components/announcements/refresh';
import { DiscoveryHeader, DiscoveryState } from '../components/discovery/DiscoveryUI';
import { useAuthStore } from '../stores/authStore';

type AnnouncementScreenProps = { initialId?: string; onBack: () => void; onOpen: (id?: string) => void; onAction: (action: AnnouncementAction) => void };
type ListState = { items: PlayerAnnouncement[]; hasMore: boolean; nextCursor: string | null; pages: number };
function mergeItems(items: PlayerAnnouncement[]) {
  return [...new Map(items.map(item => [item.id, item])).values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id));
}
export function AnnouncementScreen(props: AnnouncementScreenProps) {
  const userId = useAuthStore(state => state.user?.userId);
  return <OwnedAnnouncementScreen key={userId} {...props} />;
}
function OwnedAnnouncementScreen({ initialId, onBack, onOpen, onAction }: AnnouncementScreenProps) {
  const { language, copy } = useAnnouncementLanguage();
  const [state, setState] = useState<ListState>({ items: [], hasMore: false, nextCursor: null, pages: 0 });
  const current = useRef(state), pending = useRef(false), generation = useRef(0);
  const verified = useRef(new Map<string, number>());
  const list = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (initialId) return;
    const epoch = ++generation.current;
    let live = true, scrollTimer: ReturnType<typeof setTimeout> | undefined, lastScrollRead = -Infinity;
    const valid = () => live && generation.current === epoch;
    const mark = (ids: string[]) => ids.forEach(id => verified.current.set(id, Date.now()));
    const visibleIds = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[data-announcement-id]') || []).filter(row => {
      const bounds = row.getBoundingClientRect(); return bounds.bottom > 0 && bounds.top < window.innerHeight;
    }).map(row => row.dataset.announcementId!).slice(0, 60);
    const commit = (next: ListState) => { current.current = next; setState(next); };
    const refresher = startAnnouncementRefresh(async () => {
      if (pending.current) return;
      pending.current = true; setRefreshing(true);
      try {
        const visible = visibleIds();
        const head = await readAnnouncements('activity');
        if (!valid()) return;
        mark(head.items.map(item => item.id));
        if (!head.hasMore) commit({ items: head.items, hasMore: false, nextCursor: null, pages: 1 });
        else {
          const queried = visible.filter(id => !head.items.some(item => item.id === id));
          const updates = queried.length ? (await refreshAnnouncementItems(queried)).items : [];
          if (!valid()) return;
          mark(queried);
          const removed = new Set(queried.filter(id => !updates.some(item => item.id === id)));
          const previous = current.current;
          commit({ items: mergeItems([...previous.items.filter(item => !removed.has(item.id)), ...head.items, ...updates]),
            hasMore: previous.pages <= 1 ? head.hasMore : previous.hasMore,
            nextCursor: previous.pages <= 1 ? head.nextCursor || null : previous.nextCursor, pages: Math.max(1, previous.pages) });
        }
        setError(false);
      } catch { if (valid()) setError(true); }
      finally { if (valid()) { pending.current = false; setLoading(false); setRefreshing(false); } }
    });
    // Scrolling only checks newly visible stale rows, one bounded request. Fresh
    // loaded pages need no re-read; a three-second cap prevents scroll storms.
    const refreshVisible = async () => {
      if (!valid() || document.hidden) return;
      const ids = visibleIds().filter(id => Date.now() - (verified.current.get(id) || 0) >= 30000);
      if (!ids.length) return;
      const delay = Math.max(pending.current ? 500 : 0, 3000 - (Date.now() - lastScrollRead));
      if (delay > 0) { scrollTimer = setTimeout(refreshVisible, delay); return; }
      pending.current = true; lastScrollRead = Date.now(); setRefreshing(true);
      try {
        const result = await refreshAnnouncementItems(ids);
        if (!valid()) return;
        mark(ids);
        const removed = new Set(ids.filter(id => !result.items.some(item => item.id === id)));
        commit({ ...current.current, items: mergeItems([...current.current.items.filter(item => !removed.has(item.id)), ...result.items]) });
        setError(false);
      } catch { if (valid()) setError(true); }
      finally { if (valid()) { pending.current = false; setRefreshing(false); } }
    };
    const scroll = () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(refreshVisible, 200); };
    const scroller = list.current?.closest('main');
    scroller?.addEventListener('scroll', scroll, { passive: true });
    return () => { live = false; generation.current = epoch + 1; pending.current = false; refresher.stop(); clearTimeout(scrollTimer); scroller?.removeEventListener('scroll', scroll); };
  }, [initialId, retry]);
  const loadMore = async () => {
    if (pending.current || !current.current.hasMore) return;
    const epoch = generation.current, previous = current.current;
    pending.current = true; setRefreshing(true); setLoading(true);
    try {
      const result = await readAnnouncements('activity', undefined, previous.items.length, previous.nextCursor);
      if (epoch !== generation.current) return;
      result.items.forEach(item => verified.current.set(item.id, Date.now()));
      const next = { items: mergeItems([...current.current.items, ...result.items]), hasMore: result.hasMore, nextCursor: result.nextCursor || null, pages: previous.pages + 1 };
      current.current = next; setState(next); setError(false);
    } catch { if (epoch === generation.current) setError(true); }
    finally { if (epoch === generation.current) { pending.current = false; setLoading(false); setRefreshing(false); } }
  };
  return <main className="discovery announcements-page content-scrollable"><div className="discovery-wrap">
    <DiscoveryHeader title={copy.title} leading={<button className="announcement-back" aria-label={copy.back} onClick={onBack}>←</button>} />
    {initialId ? <AnnouncementDetail key={initialId} id={initialId} onAction={onAction} /> : <>
      {error && <div className="announcement-state" data-feedback="notice" role="alert"><p>{copy.loadError}</p><button disabled={refreshing} onClick={() => setRetry(value => value + 1)}>{copy.retry}</button></div>}
      {!loading && !error && !state.items.length && <DiscoveryState title={copy.empty} description={copy.emptyHint} />}
      <div className="announcement-list" ref={list}>{state.items.map(item => <button className="announcement-list__row" data-announcement-id={item.id} key={item.id} onClick={() => onOpen(item.id)}>
        <span><span className="announcement-purpose">{copy[item.document.purpose]}</span>{!item.viewedAt && <span className="announcement-list__unread" aria-label={copy.unread} />}<strong>{announcementText(item.document.title, language)}</strong><span className="announcement-list__summary">{announcementSummary(announcementText(item.document.body, language))}</span>{item.expired && <span className="announcement-meta">{copy.expired}</span>}</span><span className="announcement-list__arrow" aria-hidden="true">→</span>
      </button>)}</div>
      {loading && <p className="announcement-state" role="status">{copy.loading}</p>}
      {state.hasMore && !error && <button className="announcement-load-more" disabled={loading || refreshing} onClick={() => void loadMore()}>{copy.more}</button>}
    </>}
  </div></main>;
}
