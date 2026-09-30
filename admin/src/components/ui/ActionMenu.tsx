import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Button from './Button';

export function ActionMenu({ label = 'Tools', children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      if (!panel.current || !root.current) return;
      const anchor = root.current.getBoundingClientRect();
      // The entrance scales the panel. Use its layout width so it stays inside
      // the viewport after the animation finishes.
      const width = panel.current.offsetWidth;
      const left = Math.max(12, Math.min(anchor.right - width, window.innerWidth - width - 12));
      panel.current.style.left = `${left - anchor.left}px`;
      panel.current.style.right = 'auto';
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div className="admin-action-menu" ref={root}>
    <Button ref={trigger} type="button" variant="secondary" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      {label}<svg aria-hidden="true" className="ml-2 inline h-4 w-4" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
    </Button>
    {open && <div ref={panel} id={id} role="group" aria-label={label} className="admin-action-menu__panel" onClick={event => {
      if (!(event.target as Element).closest('button:not(:disabled), a')) return;
      setOpen(false);
      trigger.current?.focus();
    }}>{children}</div>}
  </div>;
}
