import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { XIcon } from '../ui/Icons';

export function CommunitySheet({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); if (prior?.isConnected) prior.focus({ preventScroll: true }); };
  }, []);
  return createPortal(<dialog ref={ref} className="community-action-sheet" aria-label={title} aria-busy={busy || undefined} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }} onClick={e => { if (!busy && e.target === e.currentTarget) onClose(); }} onKeyDown={e => {
    if (e.key !== 'Tab') return;
    const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')];
    const first = controls[0], last = controls.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  }}><div className="community-sheet-content"><span className="community-sheet-handle" aria-hidden="true" />
    <header><h2>{title}</h2><button type="button" autoFocus disabled={busy} aria-label={t('common.close')} onClick={onClose}><XIcon size={22} /></button></header>
    {children}
  </div></dialog>, document.body);
}
