import { errorText } from '../../../../lib/uiFeedback';
import { useRef, useState } from 'react';
import { Button, Textarea } from '../../components/ui';
import { communityError } from './errors';
import { useCommunityWrite } from './api';
import type { WriteDraft, WriteRequest } from './contracts';

export function ActionForm({ draft, label, allowed, onDone, onPendingChange, reload }: { draft: WriteDraft; label: string; allowed: boolean; onDone?: (result: { revision: number }) => void; onPendingChange?: (pending: boolean) => void; reload: () => Promise<unknown> }) {
  const mutation = useCommunityWrite(); const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null); const [needsReload, setNeedsReload] = useState(false); const [saved, setSaved] = useState(false);
  const pending = useRef<{ signature: string; request: WriteRequest } | null>(null); const busy = useRef(false);
  const stale = needsReload;
  if (!allowed) return <p className="text-sm text-slate-600">Your session does not permit this change.</p>;
  return <form className="space-y-3" onSubmit={async event => {
    event.preventDefault(); if (busy.current || reason.trim().length < 5 || stale) return;
    busy.current = true; onPendingChange?.(true); setError(null); setSaved(false);
    const input = { ...draft, reason: reason.trim() }; const signature = JSON.stringify(input);
    if (pending.current?.signature !== signature) pending.current = { signature, request: { ...input, requestId: crypto.randomUUID() } };
    try { const result = await mutation.mutateAsync(pending.current.request); pending.current = null; setSaved(true); setReason(''); onDone?.(result); }
    catch (failure) { setError(failure); setNeedsReload(/COMMUNITY_STALE|COMMUNITY_REQUEST_CONFLICT/.test(errorText(failure))); }
    finally { busy.current = false; onPendingChange?.(false); }
  }}>
    <label className="grid gap-2 text-sm">Reason for {label.toLowerCase()}<Textarea required minLength={5} maxLength={1000} rows={2} disabled={mutation.isPending} value={reason} onChange={event => setReason(event.target.value)} /></label>
    {!!error && <div data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{communityError(error)}{stale && <Button type="button" variant="ghost" onClick={async () => { try { await reload(); pending.current = null; setError(null); setNeedsReload(false); } catch (failure) { setError(failure); } }}>Reload latest version</Button>}</div>}
    {saved && <p role="status" className="text-sm text-emerald-700">Change saved.</p>}
    <Button type="submit" disabled={reason.trim().length < 5 || stale} loading={mutation.isPending}>{error && !stale ? `Retry ${label.toLowerCase()}` : label}</Button>
  </form>;
}
