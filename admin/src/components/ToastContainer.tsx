import { useEffect, useState } from 'react';
import { useToastStore, type Toast } from '../stores/toastStore';

function ToastItem({ toast }: { toast: Toast }) {
  const removeToast = useToastStore(s => s.removeToast);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (toast.durationMs <= 0 || hovered || focused) return;
    const timer = setTimeout(() => removeToast(toast.id), toast.durationMs);
    return () => clearTimeout(timer);
  }, [toast.id, toast.createdAt, toast.durationMs, hovered, focused, removeToast]);

  return (
    <div className="admin-toast admin-feedback-toast" data-kind={toast.kind}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={e => setFocused(e.currentTarget.contains(e.relatedTarget))}>
      <div role={toast.kind === 'error' ? 'alert' : 'status'} aria-atomic="true" className="admin-feedback-toast__copy">
        <span className="admin-feedback-toast__icon" aria-hidden="true">{toast.kind === 'success' ? '✓' : toast.kind === 'info' ? 'i' : '!'}</span>
        <div>{toast.title && <strong>{toast.title}</strong>}<p>{toast.message}</p></div>
      </div>
      <button type="button" aria-label="Dismiss notification" onClick={() => removeToast(toast.id)}>Dismiss</button>
    </div>
  );
}

export function ToastContainer() {
  const toasts = useToastStore(s => s.toasts);
  if (!toasts.length) return null;
  return <div className="admin-feedback-stack">{toasts.map(toast => <ToastItem key={toast.id} toast={toast}/>)}</div>;
}
export default ToastContainer;
