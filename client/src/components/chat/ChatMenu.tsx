import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../../hooks/useDialog';
import { XIcon } from '../ui/Icons';

export interface ChatMenuAction { label: string; icon: ReactNode; run: () => void; destructive?: boolean; disabled?: boolean }
export function ChatMenu({ title, preview, anchor, actions, hint, onClose, reactions }: {
  title: string; preview?: string; anchor: DOMRect; actions: ChatMenuAction[]; hint?: string; onClose: () => void; reactions?: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId(), ref = useRef<HTMLDivElement>(null), initial = useRef<HTMLButtonElement>(null);
  useDialog({ open: true, onClose, dialogRef: ref, initialFocusRef: initial });
  const left = Math.max(12, Math.min(anchor.right - 256, window.innerWidth - 268));
  const top = Math.max(12, Math.min(anchor.bottom + 6, window.innerHeight - (actions.length * 48 + 160 + (reactions ? 104 : 0))));
  return createPortal(<div className="chat-menu-backdrop reference-paper" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="chat-menu" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref} tabIndex={-1}
      style={{ '--menu-left': left + 'px', '--menu-top': top + 'px' } as React.CSSProperties} onClick={event => event.stopPropagation()}>
      <header><h2 id={id}>{title}</h2><button className="chat-icon-button" aria-label={t('common.close')} onClick={onClose}><XIcon size={18} /></button></header>
      {preview && <p className="chat-menu__preview">{preview}</p>}
      {reactions}
      <div className="chat-menu__actions">{actions.map((action, index) => <button key={action.label} ref={index === 0 ? initial : undefined}
        disabled={action.disabled} className={action.destructive ? 'chat-menu__destructive' : ''} onClick={() => { onClose(); setTimeout(action.run, 0); }}>
        {action.icon}<span>{action.label}</span>
      </button>)}</div>
      {hint && <p className="chat-menu__hint">{hint}</p>}
    </div>
  </div>, document.body);
}
