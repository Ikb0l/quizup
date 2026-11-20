import { errorText } from '../../../lib/uiFeedback';
import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Link } from 'react-router-dom';
import Modal from './Modal';
import { Button, Input } from './ui';
import { useRBAC } from '../hooks/useRBAC';
import rpcWithSchema from '../lib/rpc';
import { getErrorMessage } from '../lib/errors';
import { toastSuccess } from '../lib/toast';
import { SEASONS_QUERY_KEY } from '../domains/seasons/api';
import { TOURNAMENTS_QUERY_KEY } from '../domains/tournaments/api';
import { useAdminAuthStore } from '../stores/authStore';

const previewSchema = z.object({
  previewId: z.string(), expiresAtMs: z.number(), serverNowMs: z.number().optional(), kind: z.enum(['season', 'tournament']),
  mode: z.enum(['delete', 'remove_from_app']), entityId: z.string(), name: z.string(), state: z.string(),
  allowed: z.boolean(), played: z.boolean(), participants: z.number(), retainedMatches: z.number(),
  counts: z.record(z.string(), z.number()), blockers: z.array(z.string()), effects: z.array(z.string()),
});
const resultSchema = z.object({ success: z.literal(true), mode: z.enum(['delete', 'remove_from_app']), entityId: z.string(), receiptId: z.string(), retainedMatches: z.number() });

type Props = { kind: 'season' | 'tournament'; entityId: string; onRemoved: () => void; compact?: boolean };
type RemovalRequest = { previewId: string; confirmName: string; reason: string };

export default function CompetitionRemoval(props: Props) {
  const owner = useAdminAuthStore(state => state.admin?.userId ?? '');
  const { isSuperAdmin } = useRBAC();
  // A review belongs to one account and one event, even when the route reuses
  // this component or two events happen to share their display name.
  return <RemovalControls key={`${owner}:${isSuperAdmin}:${props.kind}:${props.entityId}`} {...props} owner={owner}/>;
}

function RemovalControls({ kind, entityId, onRemoved, compact = false, owner }: Props & { owner: string }) {
  const { isSuperAdmin } = useRBAC();
  const [open, setOpen] = useState(false);
  return <>
    {compact ? <Button size="sm" variant="ghost" disabled={!isSuperAdmin} title={!isSuperAdmin ? 'A super administrator must review removal.' : undefined} onClick={() => setOpen(true)}>Review removal…</Button> :
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-4">
        <div className="max-w-2xl"><h3 className="font-semibold text-sm">Remove {kind}</h3><p className="text-sm text-slate-600 mt-1">Review the players, match history, rewards and linked events before confirming removal.</p>{!isSuperAdmin && <p className="text-xs text-slate-600 mt-1">A super administrator must review and confirm this action.</p>}</div>
        <Button variant="secondary" disabled={!isSuperAdmin} onClick={() => setOpen(true)}>Review removal…</Button>
      </div>}
    {open && <RemovalDialog kind={kind} entityId={entityId} owner={owner} onClose={() => setOpen(false)} onRemoved={() => { setOpen(false); onRemoved(); }}/>}
  </>;
}

function RemovalDialog({ kind, entityId, owner, onClose, onRemoved }: Omit<Props, 'compact'> & { owner: string; onClose: () => void }) {
  const { isSuperAdmin } = useRBAC();
  const client = useQueryClient();
  const [confirmName, setConfirmName] = useState('');
  const [reason, setReason] = useState('');
  const [acknowledgedPreview, setAcknowledgedPreview] = useState<string | null>(null);
  const [needsReview, setNeedsReview] = useState(false);
  const [submitted, setSubmitted] = useState<RemovalRequest | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const alive = useRef(true), inFlight = useRef(false);
  // Fence a late response during the same commit that changes the route/account.
  useLayoutEffect(() => {
    alive.current = true;
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => { alive.current = false; window.clearInterval(timer); };
  }, []);
  const currentOwner = () => alive.current && (useAdminAuthStore.getState().admin?.userId ?? '') === owner;
  const preview = useQuery({ queryKey: ['admin', 'competition-removal-preview', owner, kind, entityId],
    queryFn: async () => {
      const data = await rpcWithSchema('admin_preview_competition_removal', { kind, entityId }, previewSchema);
      return { ...data, serverNowMs: data.serverNowMs ?? Date.now(), receivedAtMs: performance.now() };
    },
    enabled: isSuperAdmin && !submitted, staleTime: Infinity, gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const action = useMutation({ mutationFn: (request: RemovalRequest) => {
    if (!currentOwner() || !isSuperAdmin) throw new Error('A current super administrator review is required.');
    return rpcWithSchema('admin_remove_competition', request, resultSchema);
  }, onSuccess: result => {
    if (!currentOwner()) return;
    toastSuccess(`${result.mode === 'delete' ? 'Competition deleted' : 'Season removed from the app'}. Audit receipt ${result.receiptId}.`);
    onRemoved();
    void client.invalidateQueries({ queryKey: kind === 'season' ? SEASONS_QUERY_KEY : TOURNAMENTS_QUERY_KEY });
  }, onError: error => {
    if (!currentOwner()) return;
    if (/Removal request changed|Removal preview expired|Competition changed\. Review the current removal impact again|Removal blocked:|Type the exact competition name to confirm|A reason of 5–1000 characters is required/.test(errorText(error))) {
      setNeedsReview(true); setSubmitted(null);
    }
  }, onSettled: () => { inFlight.current = false; } });
  const data = preview.data;
  const acknowledged = !!data && acknowledgedPreview === data.previewId;
  const removing = data?.mode === 'remove_from_app';
  const label = removing ? 'Remove from app' : 'Permanently delete';
  const expired = !!data && data.expiresAtMs <= data.serverNowMs + Math.max(0, now - data.receivedAtMs);
  const awaitingResult = !!submitted && action.isError && !needsReview;
  const locked = action.isPending || awaitingResult;
  function submit(request: RemovalRequest) {
    if (inFlight.current || !currentOwner()) return;
    inFlight.current = true; setSubmitted(request); action.mutate(request);
  }
  async function refresh() { if (inFlight.current || awaitingResult) return; setConfirmName(''); setAcknowledgedPreview(null); setNeedsReview(false); setSubmitted(null); action.reset(); await preview.refetch(); }
  return <Modal open onClose={() => { if (!action.isPending) onClose(); }} ariaLabel={`Review ${kind} removal`}>
    <form className="bg-white rounded-xl p-5 max-w-2xl w-full space-y-4" onSubmit={e => { e.preventDefault(); if (isSuperAdmin && !locked && !preview.isFetching && !needsReview && data?.allowed && !expired && confirmName === data.name && reason.trim().length >= 5 && acknowledged) submit({ previewId: data.previewId, confirmName, reason: reason.trim() }); }}>
      <header><h2 className="text-lg font-semibold">Review {kind} removal</h2><p className="text-sm text-slate-600 mt-1">{data?.name || 'Checking the current event and its dependencies…'}</p></header>
      {preview.isFetching && <p role="status">Checking players, matches, rewards and linked records…</p>}
      {preview.error && <p data-feedback="notice" role="alert" className="text-red-700">{getErrorMessage(preview.error)}</p>}
      {data && !preview.isFetching && <>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 border-y border-slate-200 py-3 text-sm">
          <div><dt className="text-slate-500">Players</dt><dd className="font-semibold">{data.participants}</dd></div>
          <div><dt className="text-slate-500">Retained match records</dt><dd className="font-semibold">{data.retainedMatches}</dd></div>
          <div><dt className="text-slate-500">State</dt><dd className="font-semibold capitalize">{data.state.replaceAll('_', ' ')}</dd></div>
        </dl>
        <div><h3 className="font-semibold text-sm">{data.allowed ? removing ? 'Remove from app · history retained' : 'Permanent event deletion' : 'Removal is currently blocked'}</h3>
          {data.allowed ? <ul className="list-disc pl-5 mt-2 space-y-2 text-sm text-slate-600">{data.effects.map(effect => <li key={effect}>{effect}</li>)}</ul> : <><ul className="list-disc pl-5 mt-2 space-y-2 text-sm text-slate-700">{data.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul><p className="text-sm text-slate-600 mt-3">Use the event’s Cancel, Archive or result correction actions as indicated above. No records have been changed.</p><div className="flex flex-wrap gap-3 mt-3">{kind === 'season' ? <><Link className="text-primary-700 underline" onClick={onClose} to={`/seasons?season=${entityId}&tab=operations`}>Season operations →</Link><Link className="text-primary-700 underline" onClick={onClose} to={`/seasons?season=${entityId}&tab=jobs`}>Accounting jobs →</Link>{data.counts.season_championships > 0 && <Link className="text-primary-700 underline" onClick={onClose} to={`/seasons?season=${entityId}&tab=championship`}>Linked championship →</Link>}</> : <Link className="text-primary-700 underline" onClick={onClose} to={`/tournaments/${entityId}#tournament-operations`}>Tournament operations and result correction →</Link>}</div></>}
        </div>
        <details className="border-b border-slate-200 pb-3 text-sm"><summary className="cursor-pointer font-medium">Linked record counts</summary><dl className="mt-2 space-y-1">{Object.entries(data.counts).filter(([, count]) => count > 0).map(([key, count]) => <div key={key} className="flex justify-between gap-4"><dt className="capitalize">{key.replaceAll('_', ' ')}</dt><dd>{count}</dd></div>)}</dl></details>
        {data.allowed && <>
          <label className="block text-sm font-medium">Type the exact name: <span className="font-semibold">{data.name}</span><Input className="mt-1" value={confirmName} autoComplete="off" onChange={e => setConfirmName(e.target.value)} disabled={locked}/></label>
          <label className="block text-sm font-medium">Reason for removal<textarea className="input mt-1" rows={3} minLength={5} maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)} disabled={locked} placeholder="Explain what was created incorrectly and why it should be removed"/></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={acknowledged} onChange={e => setAcknowledgedPreview(e.target.checked ? data.previewId : null)} disabled={locked}/><span>I reviewed the retained history and understand that {removing ? 'this removes the season from the app while keeping its accounting evidence' : 'event deletion cannot be undone'}. Rating, XP and rewards are not reversed.</span></label>
          <p className="text-xs text-slate-500">Review expires {new Date(data.expiresAtMs).toLocaleTimeString()}. The server rechecks every dependency before applying the action.</p>
        </>}
      </>}
      {!awaitingResult && (expired || needsReview) && <p data-feedback="warning" role="alert" className="text-amber-800">Refresh the impact and review the current records before confirming.</p>}
      {action.error && <p data-feedback="notice" role="alert" className="text-red-700">{getErrorMessage(action.error)}</p>}
      {awaitingResult && <p role="status" className="text-sm text-amber-800">The result was not confirmed. Retry the same confirmed request to recover its receipt. This cannot apply removal twice, even after the review expires.</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4"><Button variant="secondary" disabled={action.isPending} onClick={onClose}>Back</Button><Button variant="secondary" loading={preview.isFetching} disabled={locked} onClick={() => void refresh()}>Refresh impact</Button>{awaitingResult ? <Button variant="danger" disabled={!isSuperAdmin} onClick={() => submitted && submit(submitted)}>Retry confirmed request</Button> : data?.allowed && <Button type="submit" variant="danger" loading={action.isPending} disabled={!isSuperAdmin || preview.isFetching || needsReview || expired || confirmName !== data.name || reason.trim().length < 5 || !acknowledged}>{label}</Button>}</div>
    </form>
  </Modal>;
}
