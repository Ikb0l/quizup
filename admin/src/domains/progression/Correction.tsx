import { useRef, useState } from 'react';
import Modal from '../../components/Modal';
import { confirmAction } from '../../lib/confirm';
import { toastSuccess } from '../../lib/toast';
import { previewProgression, progressionRequestId, useProgressionMutation } from './api';
import { Details, ErrorBanner, Field, buttonClass, inputClass, secondaryClass } from './components';
import type { Player, Preview, Receipt } from './contracts';

export default function Correction({ player, source, onClose }: { player: Player; source?: Receipt; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [xp, setXp] = useState(0);
  const [topicXp, setTopicXp] = useState<Record<string, number>>({});
  const [requestId, setRequestId] = useState(progressionRequestId);
  const previewGeneration = useRef(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const mutation = useProgressionMutation('correct');
  const reset = () => { previewGeneration.current += 1; setPreview(null); setError(null); setRequestId(progressionRequestId()); };
  const payload = () => ({ kind: 'correction', requestId, expectedRevision: player.snapshot.revision, operation: source ? 'invalidate' : 'grant', reason,
    ...(source ? { sourceId: source.sourceId } : { userId: player.user.id, overallDelta: xp, topics: Object.entries(topicXp).filter(([, delta]) => delta > 0).map(([topicId, delta]) => ({ topicId, delta })) }) });
  async function inspect() {
    const generation = ++previewGeneration.current;
    setBusy(true); setError(null); setPreview(null);
    try { const result = await previewProgression(payload()); if (generation === previewGeneration.current) setPreview(result); } catch (e) { if (generation === previewGeneration.current) setError(e); } finally { setBusy(false); }
  }
  async function apply() {
    if (!preview?.previewHash) return;
    if (!await confirmAction({ title: source ? 'Invalidate this progression source?' : 'Apply this exceptional XP grant?', message: 'Apply exactly the displayed correction. Ledger history is retained. The account revision and preview hash are checked again under lock.', confirmLabel: 'Apply previewed correction', tone: 'danger' })) return;
    try { await mutation.mutateAsync({ ...payload(), previewHash: preview.previewHash }); toastSuccess('Correction applied. The receipt is available in history.'); onClose(); } catch { /* Keep the idempotency key for a network retry. */ }
  }
  return <Modal open onClose={onClose} ariaLabel="Progression correction"><div className="mx-auto max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 sm:p-6"><h2 className="text-xl font-semibold">{source ? 'Invalidate source' : 'Exceptional grant'}</h2>
    <p className="mt-2 text-sm text-slate-600">{player.user.displayName} · Current revision {player.snapshot.revision}</p>
    <div className="mt-4 space-y-4"><p className="text-sm">{source ? 'The original award is reversed through a signed correction. The preview includes XP, counter and ownership changes. Previously capped awards are not redistributed.' : 'Grant up to 10,000 overall XP with an explicit topic allocation. This does not invent correct-answer or competitive-win facts.'}</p>
      {source && <p className="break-all text-xs text-slate-500">Source {source.sourceId}</p>}
      {!source && <><Field label="Overall XP"><input className={inputClass} type="number" min={1} max={10000} step={1} value={xp} onChange={e => { setXp(Number(e.target.value)); reset(); }} /></Field>
        <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Topic allocation (optional; total cannot exceed overall XP)</legend>{player.topics.map(t => <Field key={t.topicId} label={t.name}><input className={inputClass} type="number" min={0} max={10000} step={1} value={topicXp[t.topicId] || 0} onChange={e => { setTopicXp({ ...topicXp, [t.topicId]: Number(e.target.value) }); reset(); }} /></Field>)}{!player.topics.length && <p className="text-sm text-slate-500">This account has no topic history. The exceptional grant will apply to overall XP only.</p>}</fieldset></>}
      <Field label="Private support reason"><textarea className={inputClass} value={reason} maxLength={1000} onChange={e => { setReason(e.target.value); reset(); }} /></Field><ErrorBanner error={error || mutation.error} />
      {preview && <section role="status" className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4"><h3 className="font-semibold">Correction impact at revision {preview.expectedRevision}</h3><Details value={preview.impact || Object.fromEntries(Object.entries(preview).filter(([key]) => !['previewHash', 'catalogue', 'valid'].includes(key)))} /></section>}
      <div className="flex flex-wrap justify-end gap-3"><button className={secondaryClass} onClick={onClose} disabled={mutation.isPending}>Close</button><button className={secondaryClass} disabled={reason.trim().length < 5 || (!source && (xp < 1 || xp > 10000)) || busy || mutation.isPending} onClick={() => void inspect()}>{busy ? 'Calculating…' : 'Preview correction'}</button><button className={buttonClass} disabled={!preview?.previewHash || preview.expectedRevision !== player.snapshot.revision || mutation.isPending} onClick={() => void apply()}>{mutation.isPending ? 'Applying…' : 'Apply previewed correction'}</button></div>
    </div></div></Modal>;
}
