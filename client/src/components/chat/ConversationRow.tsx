import { useAccent, useChange } from '../../hooks/useAccent';
import { useEffect, useId, useRef, useState, type ReactNode, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArchiveIcon, TrashIcon } from '../ui/Icons';
import '../../styles/chat-inbox-gestures.css';

const ACTION_WIDTH = 160;
type Gesture = { pointerId: number; x: number; y: number; start: number; offset: number; horizontal: boolean };

/** A swipe only reveals actions. Deleting still opens the existing confirmation. */
export function ConversationRow({ name, unread, selected, archived, busy, open, onOpenChange, onOpen, onMenu, onArchive, onDelete, children }: {
  name: string; unread: boolean; selected: boolean; archived: boolean; busy: boolean; open: boolean;
  onOpenChange: (open: boolean) => void; onOpen: () => void; onMenu: (anchor: DOMRect) => void;
  onArchive: () => void; onDelete: () => void; children: ReactNode;
}) {
  const { t } = useTranslation();
  const actionsId = useId();
  const rowRef = useRef<HTMLButtonElement>(null);
  const accent = useAccent();
  useChange(name, unread, () => {
    if (unread) accent(rowRef.current?.querySelector('.chat-unread'), 'bookmark');
  });
  const gesture = useRef<Gesture | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<number | null>(null);
  const clearHold = () => { if (hold.current) clearTimeout(hold.current); hold.current = null; };
  useEffect(() => () => { if (hold.current) clearTimeout(hold.current); }, []);
  const showMenu = () => {
    clearHold();
    onOpenChange(false);
    if (rowRef.current) {
      rowRef.current.focus({ preventScroll: true });
      onMenu(rowRef.current.getBoundingClientRect());
    }
  };
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    suppressClick.current = false;
    if (!event.isPrimary || event.pointerType === 'mouse' || event.button !== 0) return;
    clearHold();
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: open ? -ACTION_WIDTH : 0, offset: open ? -ACTION_WIDTH : 0, horizontal: false };
    if (!open) onOpenChange(false);
    hold.current = setTimeout(() => {
      suppressClick.current = true;
      gesture.current = null;
      showMenu();
    }, 500);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    if (!current.horizontal && Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
    clearHold();
    suppressClick.current = true;
    if (!current.horizontal) {
      if (Math.abs(dy) >= Math.abs(dx) || (dx > 0 && !open)) { gesture.current = null; return; }
      current.horizontal = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    current.offset = Math.max(-ACTION_WIDTH, Math.min(0, current.start + dx));
    setDrag(current.offset);
  };
  const finish = (cancelled: boolean) => {
    clearHold();
    const current = gesture.current;
    if (current?.horizontal && !cancelled) onOpenChange(current.offset < -ACTION_WIDTH / 3);
    if (cancelled) suppressClick.current = true;
    gesture.current = null;
    setDrag(null);
  };
  return <li className="chat-inbox__item" data-actions-open={open || undefined} data-dragging={drag !== null || undefined}>
    <div className="chat-inbox__swipe-actions" id={actionsId} aria-hidden={!open}>
      <button tabIndex={open ? 0 : -1} disabled={busy || !open} className="chat-inbox__archive" onClick={() => { onOpenChange(false); onArchive(); }}>
        <ArchiveIcon size={24} /><span>{t(archived ? 'chat.unarchive' : 'chat.archive')}</span>
      </button>
      <button tabIndex={open ? 0 : -1} disabled={busy || !open} className="chat-inbox__delete" onClick={() => { onOpenChange(false); onDelete(); }}>
        <TrashIcon size={24} /><span>{t('chat.deleteChat')}</span>
      </button>
    </div>
    <button ref={rowRef} className={'chat-inbox__row' + (unread ? ' chat-inbox__row--unread' : '') + (selected ? ' chat-inbox__row--selected' : '')}
      style={{ transform: `translateX(${drag ?? (open ? -ACTION_WIDTH : 0)}px)` }}
      aria-current={selected ? 'true' : undefined} aria-expanded={open} aria-controls={actionsId}
      onPointerDown={start} onPointerMove={move} onPointerUp={() => finish(false)} onPointerCancel={() => finish(true)}
      onClick={event => {
        if (suppressClick.current && event.detail !== 0) { event.preventDefault(); return; }
        if (open) onOpenChange(false); else onOpen();
      }}
      onContextMenu={event => { event.preventDefault(); suppressClick.current = true; gesture.current = null; setDrag(null); showMenu(); }}
      onKeyDown={event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); showMenu(); }
        if (event.key === 'Escape' && open) { event.preventDefault(); onOpenChange(false); }
      }}>
      {children}
    </button>
    <button className="chat-inbox__keyboard-options" aria-label={t('chat.optionsFor', { name })} onClick={showMenu}>{t('chat.optionsFor', { name })}</button>
  </li>;
}
