import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useChatStore, type ReadingAnchor } from '../../stores/chatStore';

export function useChatReading(peerId: string, blocked: boolean) {
  const state = useChatStore(useShallow(state => ({
    messages: state.messages, outbox: state.outbox, loading: state.loading, loadingMore: state.loadingMore,
    scrollTarget: state.scrollTarget, nextAfter: state.nextAfter, syncError: state.syncError, readError: state.readError,
    historyRange: state.historyRange, readPending: state.readPending,
    readSequence: state.conversation?.readSequence,
  })));
  const scroll = useRef<HTMLDivElement>(null), following = useRef(false), appliedTarget = useRef(-1);
  const anchor = useRef<ReadingAnchor | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const capture = useCallback(() => {
    const element = scroll.current;
    if (!element || element.hidden) return anchor.current;
    const top = element.getBoundingClientRect().top;
    const row = [...element.querySelectorAll<HTMLElement>('[data-message-id]')].find(row => row.getBoundingClientRect().bottom > top + 2);
    return row ? { id: row.dataset.messageId!, sequence: Number(row.dataset.sequence), offset: row.getBoundingClientRect().top - top } : null;
  }, []);
  const onScroll = () => {
    const element = scroll.current;
    if (!element || useChatStore.getState().loading) return;
    following.current = element.scrollHeight - element.clientHeight - element.scrollTop < 48;
    setAtBottom(following.current);
    anchor.current = capture();
    if (anchor.current) useChatStore.getState().rememberAnchor(anchor.current);
  };
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || element.hidden || state.loading) return;
    const target = state.scrollTarget;
    if (target && target.serial !== appliedTarget.current) {
      appliedTarget.current = target.serial;
      if (target.latest) element.scrollTop = element.scrollHeight;
      else {
        const row = element.querySelector<HTMLElement>('[data-message-id="' + target.id + '"]');
        if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - target.offset;
      }
      following.current = element.scrollHeight - element.clientHeight - element.scrollTop < 48;
      anchor.current = capture();
    } else if (following.current && state.nextAfter == null) element.scrollTop = element.scrollHeight;
    else if (anchor.current) {
      const saved = anchor.current;
      const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
      const row = rows.find(row => row.dataset.messageId === saved.id) || rows.reduce<HTMLElement | null>((nearest, row) =>
        !nearest || Math.abs(Number(row.dataset.sequence) - saved.sequence) < Math.abs(Number(nearest.dataset.sequence) - saved.sequence) ? row : nearest, null);
      if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset;
      anchor.current = capture();
    }
  }, [state.messages, state.outbox, state.loading, state.loadingMore, state.scrollTarget, state.nextAfter, state.syncError, state.readError, blocked, capture]);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const resize = new ResizeObserver(() => {
      if (following.current && useChatStore.getState().nextAfter == null) element.scrollTop = element.scrollHeight;
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  const markVisible = useCallback((retry = false) => {
      const current = useChatStore.getState(), element = scroll.current;
      if (blocked || document.hidden || !document.hasFocus() || !element || element.hidden || current.peerId !== peerId || current.loading || current.readError && !retry) return;
      const bounds = element.getBoundingClientRect();
      const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')].filter(row => {
        const rect = row.getBoundingClientRect();
        return rect.top < bounds.bottom - 12 && rect.bottom > bounds.top + 12;
      });
      if (rows.length) void current.markRead(Number(rows.at(-1)!.dataset.sequence), Number(rows[0].dataset.sequence));
  }, [blocked, peerId]);
  useEffect(() => {
    const acknowledge = () => markVisible();
    acknowledge();
    window.addEventListener('focus', acknowledge); document.addEventListener('visibilitychange', acknowledge);
    const element = scroll.current; element?.addEventListener('scroll', acknowledge);
    return () => { window.removeEventListener('focus', acknowledge); document.removeEventListener('visibilitychange', acknowledge); element?.removeEventListener('scroll', acknowledge); };
  }, [markVisible, state.loading, state.messages, state.historyRange, state.readPending, state.readError, state.readSequence]);
  const load = (direction: 'older' | 'newer') => {
    anchor.current = capture(); following.current = false;
    void useChatStore.getState()[direction === 'older' ? 'loadOlder' : 'loadNewer']();
  };
  const latest = async () => {
    if (useChatStore.getState().nextAfter != null) await useChatStore.getState().navigate('latest');
    following.current = true; setAtBottom(true);
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  };
  return { scroll, atBottom, onScroll, capture, load, latest, retryRead: () => markVisible(true) };
}
