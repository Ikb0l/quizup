import { getErrorMessage } from '../../lib/errors';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { useRBAC } from '../../hooks/useRBAC';
import { Button } from '../../components/ui';
import '../gameSettings/ranked-conduct.css';

const eventSchema = z.object({ matchId: z.string(), at: z.number(), opponentId: z.string().nullable().optional() });
const schema = z.object({ serverTimeMs: z.number(), cooldownUntil: z.number(), revision: z.number(), reviewRequired: z.boolean(),
  history: z.array(eventSchema.extend({ reason: z.string() })), reviewEvents: z.array(eventSchema.extend({ kind: z.string() })),
  lifts: z.array(z.object({ actorId: z.string(), reason: z.string(), at: z.number(), previousCooldownUntil: z.number() })) });
const reasonNames: Record<string, string> = {
  surrender: 'Left match', disconnect: 'Reconnect allowance expired', no_show: 'Did not join', afk: 'Inactive',
  shared_disconnect: 'Both disconnected', forfeit_win: 'Opponent forfeited',
};

function remainingTime(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return [days ? `${days}d` : '', hours ? `${hours}h` : '', minutes ? `${minutes}m` : '', `${seconds % 60}s`].filter(Boolean).join(' ');
}
function EventTime({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}<br />
    {new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>;
}
function MatchDetails({ event }: { event: z.infer<typeof eventSchema> }) {
  return <details><summary>Match details</summary><dl><dt>Match ID</dt><dd>{event.matchId}</dd>
    {event.opponentId && <><dt>Opponent ID</dt><dd>{event.opponentId}</dd></>}</dl></details>;
}

export function RankedConductPanel({ userId }: { userId: string }) {
  const { canPerform } = useRBAC();
  const [reason, setReason] = useState('');
  const [showLift, setShowLift] = useState(false);
  const [reviewedRevision, setReviewedRevision] = useState<number | null>(null);
  const [liftedRevision, setLiftedRevision] = useState<number | null>(null);
  const submitting = useRef(false);
  const [visibleIncidents, setVisibleIncidents] = useState(5);
  const [now, setNow] = useState(Date.now);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const query = useQuery({ queryKey: ['admin', 'ranked-conduct', userId],
    queryFn: () => rpcWithSchema('admin_get_ranked_conduct', { userId }, schema),
    refetchInterval: query => query.state.data && query.state.data.cooldownUntil > query.state.data.serverTimeMs ? 30000 : false });
  const data = query.data;
  // A duration derived from server time remains correct when the admin's clock differs.
  const deadline = data ? query.dataUpdatedAt + data.cooldownUntil - data.serverTimeMs : 0;
  const remaining = Math.max(0, deadline - Math.max(now, query.dataUpdatedAt));
  const restricted = remaining > 0;
  const conductChanged = showLift && data?.revision !== reviewedRevision;
  const liftNeedsRefresh = liftedRevision !== null && (!data || data.revision <= liftedRevision);
  useEffect(() => {
    if (deadline <= Date.now()) return;
    const timer = window.setInterval(() => {
      const time = Date.now(); setNow(time);
      if (time >= deadline) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  const lift = useMutation({ mutationFn: async () => {
    if (!data || reviewedRevision === null || conductChanged) throw new Error('Review the latest conduct before lifting the restriction.');
    const payload = { userId, expectedRevision: reviewedRevision, reason: reason.trim() };
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
    await rpcWithSchema('admin_lift_ranked_restriction', { ...payload, operationId: attempt.current.id }, z.object({ success: z.literal(true) }));
  }, onSuccess: async () => {
    setLiftedRevision(reviewedRevision); attempt.current = null; setReason(''); setShowLift(false); setReviewedRevision(null);
    await query.refetch();
  },
  onSettled: () => { submitting.current = false; } });
  const history = data?.history.slice().reverse() || [];
  return <section className="conduct-panel operations-section space-y-5" aria-label="Ranked conduct">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold text-slate-900">Ranked conduct</h2><p className="mt-1 text-sm text-slate-500">Restrictions and match incidents</p></div>
      <Button type="button" variant="secondary" onClick={() => void query.refetch()} disabled={query.isFetching}>Refresh conduct</Button>
    </div>
    {query.isPending && <p role="status" className="text-sm text-slate-500">Loading conduct…</p>}
    {query.error && <p data-feedback="notice" role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{data ? 'Showing the last known status. ' : ''}{getErrorMessage(query.error, "Couldn’t load player restrictions. Refresh to try again.")}</p>}
    {liftNeedsRefresh && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">Restriction removal saved. Refresh conduct to confirm the current status.</p>}
    {data && <>
      <div className={`rounded-lg border p-4 ${restricted ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${restricted ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'}`}>
              {restricted ? 'Ranked restricted' : 'Ranked available'}
            </span>
            {restricted ? <>
              <p className="mt-2 text-xl font-semibold tabular-nums text-slate-900" aria-label="Restriction time remaining">{remainingTime(remaining)} <span className="text-sm font-normal">remaining</span></p>
              <p className="mt-1 text-xs text-slate-600">Until {new Date(data.cooldownUntil).toLocaleString()} · Practice remains available.</p>
            </> : <p className="mt-2 text-sm text-slate-700">No active ranked restriction.</p>}
          </div>
          {restricted && canPerform('unban_user') && !showLift && !liftNeedsRefresh && <Button type="button" variant="secondary" onClick={() => {
            setReviewedRevision(data.revision); setShowLift(true); lift.reset();
          }}>Lift restriction</Button>}
        </div>
      </div>
      {data.reviewRequired && <p role="status" className="rounded-lg border border-amber-200 p-3 text-sm text-amber-900"><strong>Review recommended.</strong> Repeated leaving or unusual forfeit patterns were recorded. This flag does not establish cheating.</p>}
      {restricted && canPerform('unban_user') && showLift && <form onSubmit={event => {
        event.preventDefault();
        if (reason.trim().length >= 5 && reason.trim().length <= 1000 && !conductChanged && !submitting.current && !query.isFetching) {
          submitting.current = true; lift.mutate();
        }
      }} className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
        <label className="block text-sm font-medium text-slate-800">Reason for lifting restriction
          <textarea autoFocus value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={1000} required rows={3}
            disabled={lift.isPending} aria-describedby="conduct-lift-hint" className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3 text-base" />
        </label>
        <p id="conduct-lift-hint" className="text-xs leading-relaxed text-slate-600">Removes the current cooldown. Incident history and ratings are preserved. Your identity and reason are recorded. Use at least 5 characters.</p>
        {conductChanged && <div data-feedback="warning" role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p>The restriction changed while this form was open. Review the updated status and incident history before continuing.</p>
          <Button type="button" variant="secondary" className="mt-3" disabled={query.isFetching || lift.isPending} onClick={() => {
            setReviewedRevision(data.revision); attempt.current = null; lift.reset();
          }}>Use reviewed restriction</Button>
        </div>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={lift.isPending} disabled={conductChanged || query.isFetching || reason.trim().length < 5}>Lift ranked restriction</Button>
          <Button type="button" variant="secondary" disabled={lift.isPending} onClick={() => setShowLift(false)}>Cancel</Button>
        </div>
        {lift.error && <p data-feedback="notice" role="alert" className="text-sm text-red-700">{getErrorMessage(lift.error, 'The change wasn’t confirmed. Refresh the player’s restrictions.')}</p>}
      </form>}
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Recent incidents <span className="ml-1 font-normal text-slate-500">({history.length})</span></h3>
        {!history.length ? <p className="mt-3 text-sm text-slate-500">No recorded incidents.</p> : <>
          <ol className="conduct-events mt-3">{history.slice(0, visibleIncidents).map(event => <li key={event.matchId}>
            <EventTime at={event.at} /><div className="min-w-0"><p className="text-sm font-medium text-slate-800">{reasonNames[event.reason] || event.reason}</p><MatchDetails event={event} /></div>
          </li>)}</ol>
          {visibleIncidents < history.length && <Button type="button" variant="secondary" onClick={() => setVisibleIncidents(count => count + 10)}>Show more incidents ({history.length - visibleIncidents} remaining)</Button>}
        </>}
      </div>
      {!!data.reviewEvents.length && <details className="conduct-audit border-t border-slate-200 pt-2"><summary>Forfeit wins and shared disconnects ({data.reviewEvents.length})</summary>
        <ol className="conduct-events">{data.reviewEvents.slice().reverse().map(event => <li key={event.matchId}>
          <EventTime at={event.at} /><div className="min-w-0"><p className="text-sm font-medium text-slate-800">{reasonNames[event.kind] || event.kind}</p><MatchDetails event={event} /></div>
        </li>)}</ol>
      </details>}
      {!!data.lifts.length && <details className="conduct-audit border-t border-slate-200 pt-2"><summary>Restriction removal history ({data.lifts.length})</summary>
        <ol className="conduct-events">{data.lifts.slice().reverse().map((entry, index) => <li key={`${entry.at}:${index}`}>
          <EventTime at={entry.at} /><div className="min-w-0"><p className="text-sm text-slate-800 [overflow-wrap:anywhere]">{entry.reason}</p>
            <details><summary>Audit details</summary><dl><dt>Admin ID</dt><dd>{entry.actorId}</dd><dt>Previous restriction end</dt><dd>{new Date(entry.previousCooldownUntil).toLocaleString()}</dd></dl></details>
          </div>
        </li>)}</ol>
      </details>}
    </>}
  </section>;
}
