import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useProgressionMutation, useProgressionSources, useProgressionPlayer, progressionRequestId } from './api';
import { Card, Details, ErrorBanner, Time, buttonClass, inputClass, secondaryClass } from './components';
import type { Source } from './contracts';
import Correction from './Correction';

export default function ProgressionQueue({ canRetry, canCorrect }: { canRetry: boolean; canCorrect: boolean }) {
  const [status, setStatus] = useState('pending');
  const [cursor, setCursor] = useState<string>();
  const query = useProgressionSources({ status, cursor });
  return <div className="space-y-6"><Card title="Recovery queue"><p className="text-sm text-slate-600">Sources are processed in order for each player. A blocking source must be resolved before later awards can apply. Errors display a safe class; detailed source facts remain on the server.</p><label className="block text-sm font-medium">Source state<select className={`${inputClass} mt-1`} value={status} onChange={e => { setStatus(e.target.value); setCursor(undefined); }}><option value="pending">Pending</option><option value="review_required">Operator review</option><option value="applied">Applied</option><option value="ineligible">Ineligible</option><option value="all">All sources</option></select></label><ErrorBanner error={query.error} />
    {query.isLoading && <p role="status">Loading sources…</p>}{query.data?.items.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No sources in this state.</p>}
    {query.data?.items.map(source => <QueueItem key={source.id} source={source} canRetry={canRetry} canCorrect={canCorrect} />)}
    <div className="flex gap-3">{cursor && <button className={secondaryClass} onClick={() => setCursor(undefined)}>Newest sources</button>}{query.data?.nextCursor && <button className={secondaryClass} onClick={() => setCursor(query.data?.nextCursor || undefined)}>Older sources</button>}</div>
  </Card></div>;
}
function QueueItem({ source, canRetry, canCorrect }: { source: Source; canRetry: boolean; canCorrect: boolean }) {
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState(progressionRequestId);
  const retry = useProgressionMutation('retry');
  const [resolving, setResolving] = useState(false);
  const player = useProgressionPlayer(resolving ? source.userId : '');
  return <details className="rounded-lg border border-slate-200 p-3"><summary className="flex min-h-11 cursor-pointer flex-wrap justify-between gap-2 text-sm"><strong>{source.mode.replaceAll('_', ' ')} · {source.status.replaceAll('_', ' ')}</strong><span><Time value={source.completedAtMs} /></span></summary><div className="mt-3 space-y-3 border-t border-slate-100 pt-3 text-sm"><p className="break-all">Source {source.id}</p><Link className="inline-flex min-h-11 items-center font-medium text-primary-700 underline" to={`/progression?tab=players&userId=${encodeURIComponent(source.userId)}`}>Inspect player {source.userId}</Link>
    <p>Sequence {source.sequence} · Attempts {source.attempts} · Next attempt <Time value={source.nextAttemptAt} /></p>{source.errorClass && <p className="text-amber-800">Error class: {source.errorClass.replaceAll('_', ' ')}</p>}{source.blockingSourceId && <p className="break-all text-amber-800">Blocked by source {source.blockingSourceId}. Resolve the predecessor first.</p>}{source.invalidated && <p>Invalidated by an audited correction.</p>}
    {canRetry && ['pending', 'review_required'].includes(source.status) && <div className="space-y-3"><label className="block font-medium">Retry reason<textarea className={`${inputClass} mt-1`} maxLength={1000} value={reason} onChange={e => { setReason(e.target.value); setRequestId(progressionRequestId()); }} /></label><ErrorBanner error={retry.error} /><button className={buttonClass} disabled={reason.trim().length < 5 || retry.isPending || !!source.blockingSourceId} onClick={() => void retry.mutateAsync({ sourceId: source.id, reason, requestId }).catch(() => undefined)}>{retry.isPending ? 'Scheduling…' : 'Retry source'}</button>{retry.data && <div role="status"><Details value={retry.data} /></div>}</div>}
    {canCorrect && ['pending', 'review_required'].includes(source.status) && <button className={secondaryClass} onClick={() => setResolving(true)}>Preview terminal resolution</button>}
    {resolving && <ErrorBanner error={player.error} />}
    {resolving && player.data && <Correction player={player.data} source={{ sourceId: source.id, matchId: source.matchId, status: source.status }} onClose={() => setResolving(false)} />}
  </div></details>;
}
