import '../domains/operations/operations.css';
import { useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Button, Input, PageHeader, Select, Textarea } from '../components/ui';
import { FairPlayReviewError, useFairPlayDetail, useFairPlayReview } from '../domains/fairPlay/api';
import { fairPlayReviewRequestSchema, type FairPlayAction, type FairPlayDetail, type FairPlayReviewRequest } from '../domains/fairPlay/contracts';
import { FairPlayHealthLine, FairPlayProfileLink, FairPlayStatus } from '../domains/fairPlay/components';
import { fairPlayDate, localReviewDate } from '../domains/fairPlay/format';
import { readPendingReview, savePendingReview, clearPendingReview } from '../domains/fairPlay/pendingReview';
import { getErrorMessage } from '../lib/errors';
import { hasCapability } from '../lib/permissions';
import { useAdminAuthStore } from '../stores/authStore';

const actionLabels: Record<FairPlayAction, string> = { claim: 'Claim review', release: 'Release assignment', note: 'Add note',
  monitor: 'Monitor', clear: 'Clear concern', confirm: 'Confirm concern', reopen: 'Reopen review' };

export function FairPlayReviewForm({ detail, refresh, refreshing, refreshFailed }: { detail: FairPlayDetail; refresh: () => void; refreshing: boolean; refreshFailed: boolean }) {
  const admin = useAdminAuthStore(state => state.admin), mutation = useFairPlayReview();
  const [restored] = useState(() => readPendingReview(admin?.userId || '', detail.case.id));
  const [reviewed, setReviewed] = useState(() => restored ? { ...detail.case, revision: restored.expectedRevision, evidenceRevision: restored.expectedEvidenceRevision } : detail.case);
  const [action, setAction] = useState<FairPlayAction>(restored?.action || (detail.case.assignedTo ? 'note' : 'claim'));
  const [reason, setReason] = useState(restored?.reason || ''), [monitorUntil, setMonitorUntil] = useState(() => localReviewDate(restored?.monitorUntil));
  const [error, setError] = useState<string | null>(null), [saved, setSaved] = useState(false);
  const [uncertain, setUncertain] = useState(!!restored), [conflict, setConflict] = useState(false);
  const operation = useRef<FairPlayReviewRequest | null>(restored), saving = useRef(false);
  const canReview = hasCapability(admin?.capabilities, 'fair_play.review');
  const manage = hasCapability(admin?.capabilities, 'fair_play.manage');
  const owns = !detail.case.assignedTo || detail.case.assignedTo === admin?.userId || manage;
  const stale = detail.case.revision !== reviewed.revision || detail.case.evidenceRevision !== reviewed.evidenceRevision;
  const closed = detail.case.status === 'closed';
  const actions: FairPlayAction[] = ['note'];
  if (!closed) {
    if (!detail.case.assignedTo) actions.unshift('claim');
    if (detail.case.assignedTo && owns) actions.push('release');
    if (owns) actions.push('monitor', 'clear', 'confirm');
  } else if (manage) actions.push('reopen');
  if (uncertain && !actions.includes(action)) actions.unshift(action);
  const selected = actions.includes(action) ? action : actions[0] || 'note';
  if (!canReview) return <p className="text-sm text-slate-600">Your role can read evidence. A reviewer records findings.</p>;
  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault();
    if (saving.current || (!uncertain && (stale || conflict || refreshFailed))) return;
    saving.current = true; setError(null); setSaved(false);
    try {
      if (!operation.current) {
        const parsed = fairPlayReviewRequestSchema.safeParse({ id: reviewed.id, operationId: crypto.randomUUID(),
          expectedRevision: reviewed.revision, expectedEvidenceRevision: reviewed.evidenceRevision,
          action: selected, reason, ...(selected === 'monitor' && monitorUntil ? { monitorUntil: new Date(monitorUntil).toISOString() } : {}) });
        if (!parsed.success) throw new FairPlayReviewError('validation', parsed.error.issues[0]?.message || 'Check the review fields.');
        if (selected === 'monitor' && (!monitorUntil || new Date(monitorUntil).getTime() <= Date.now())) throw new FairPlayReviewError('validation', 'Choose a future monitoring date.');
        // Persist before sending so a reload after a lost acknowledgement can
        // retry the same operation instead of appending a duplicate decision.
        savePendingReview(admin?.userId || '', parsed.data);
        operation.current = parsed.data;
      }
      const result = await mutation.mutateAsync(operation.current);
      clearPendingReview(admin?.userId || '', reviewed.id);
      operation.current = null; setReviewed(result.case); setReason(''); setAction('note'); setSaved(true); setUncertain(false); setConflict(false);
    } catch (failure) {
      const definite = failure instanceof FairPlayReviewError && failure.code !== 'unavailable';
      if (definite) { operation.current = null; clearPendingReview(admin?.userId || '', reviewed.id); }
      setUncertain(!definite && !!operation.current);
      if (failure instanceof FairPlayReviewError && failure.code === 'conflict') { setConflict(true); refresh(); }
      setError(getErrorMessage(failure));
    } finally { saving.current = false; }
  }}>
    {(stale || conflict) && !uncertain && <div className="fair-play-notice">The case or evidence changed. Review the updated evidence before saving.
      <Button variant="ghost" disabled={mutation.isPending || refreshing || (conflict && !stale)} onClick={() => {
        setReviewed(detail.case); setConflict(false); setError(null); setSaved(false);
      }}>Use this evidence revision</Button>
    </div>}
    {!owns && !closed && <p className="text-sm text-slate-600">Another reviewer owns this case. You can add a note.</p>}
    {closed && <p className="text-sm text-slate-600">This review is closed. Notes preserve follow-up context; a manager can reopen the review.</p>}
    <label className="grid gap-2 text-sm">Action<Select aria-label="Action" value={selected} disabled={mutation.isPending || uncertain} onChange={event => { setAction(event.target.value as FairPlayAction); setSaved(false); }}>
      {actions.map(value => <option key={value} value={value}>{actionLabels[value]}</option>)}
    </Select></label>
    {selected === 'monitor' && <label className="grid gap-2 text-sm">Review again on<Input aria-label="Review again on" type="datetime-local" required value={monitorUntil} disabled={mutation.isPending || uncertain} onChange={event => setMonitorUntil(event.target.value)} /></label>}
    <label className="grid gap-2 text-sm">Reason or note<Textarea aria-label="Reason or note" value={reason} minLength={5} maxLength={1000} required rows={4} disabled={mutation.isPending || uncertain}
      onChange={event => { setReason(event.target.value); setSaved(false); }} placeholder="Record the evidence you reviewed and your reasoning." /></label>
    {(selected === 'confirm' || selected === 'clear') && <p className="text-xs leading-relaxed text-slate-600">This closes the review with a finding. Account access, ratings and season eligibility stay unchanged.</p>}
    {error && <p data-feedback="notice" role="alert" className="break-words text-sm text-red-700">{error}</p>}
    {uncertain && <p role="status" className="fair-play-notice">The save could not be confirmed. Retry the same request to check its result safely.</p>}
    {saved && <p role="status" className="text-sm text-emerald-700">Review saved.</p>}
    <Button type="submit" loading={mutation.isPending} disabled={!uncertain && (stale || conflict || refreshFailed || reason.trim().length < 5)}>{uncertain ? 'Retry same request' : 'Save review'}</Button>
    <p className="text-xs text-slate-500">Evidence revision {reviewed.evidenceRevision} · Case revision {reviewed.revision}</p>
  </form>;
}

export default function FairPlayDetailPage() {
  const { id = '' } = useParams(), location = useLocation();
  const query = useFairPlayDetail(id), detail = query.data;
  const admin = useAdminAuthStore(state => state.admin);
  const userTools = hasCapability(admin?.capabilities, 'users.view');
  const matchTools = hasCapability(admin?.capabilities, 'matches.view');
  return <div className="page-shell operations-page">
    <PageHeader title="Fair-play review" actions={<Link className="btn btn-secondary" to={'/fair-play' + location.search}>← Review queue</Link>} />
    <div><Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh evidence</Button></div>
    {query.error && <div data-feedback="notice" role="alert" className="fair-play-notice">{getErrorMessage(query.error)}{detail && ' Previously loaded evidence is shown. Refresh before making a new decision.'}</div>}
    {!detail ? <p role="status">{query.isPending ? 'Loading evidence…' : 'This review is unavailable.'}</p> : <>
      <FairPlayHealthLine health={detail.health} />
      <div className="fair-play-layout">
        <div className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div><h1 className="break-words text-xl font-semibold text-slate-900">{detail.case.displayName || detail.case.username || 'Player'}</h1>
              {userTools && <FairPlayProfileLink userId={detail.case.userId} name="Open player account" />}</div>
            <FairPlayStatus item={detail.case} />
          </div>
          <p className="mt-3 break-words text-sm text-slate-600">{detail.case.reasonSummary}</p>
          <p className="mt-2 text-xs text-slate-500">Assigned: {detail.case.assignedTo === admin?.userId ? 'you' : detail.case.assignedTo ? detail.case.assignedName || 'another reviewer' : 'unassigned'} · Opened {fairPlayDate(detail.case.createdAt)}</p>
          {detail.case.monitorUntil && <p className="mt-2 text-sm text-slate-600">Review again: {fairPlayDate(detail.case.monitorUntil)}</p>}
          {detail.case.previousCaseId && <p className="mt-3 text-sm"><Link className="fair-play-link" to={'/fair-play/' + encodeURIComponent(detail.case.previousCaseId)}>Open previous review ↗</Link></p>}
          <section className="fair-play-section" aria-labelledby="fair-play-signals"><h2 id="fair-play-signals">Why this was flagged</h2>
            {!detail.evidence.signals.length && <p className="text-sm text-slate-600">The updated evidence no longer meets the detector thresholds. Review the full context before recording a finding.</p>}
            <ul className="divide-y divide-slate-100">{detail.evidence.signals.map(signal => <li key={signal.key + ':' + signal.opponentIds.join(',')} className="space-y-1 py-3 first:pt-0">
              <h3 className="text-sm font-semibold">{signal.label}</h3>
              <p className="text-sm text-slate-600">{signal.count} qualifying wins · {signal.oneSidedWins} wins in {signal.oneSidedGames} relevant games</p>
              <p className="text-xs text-slate-500">{signal.gain} positive rating points in this pattern{signal.key === 'new_opponent_gain_concentration' ? ` · ${(signal.concentrationBps / 100).toFixed(0)}% of positive gains` : ''}</p>
            </li>)}</ul>
            <details className="fair-play-rules mt-4"><summary>Detection rules and limits</summary>
              <p className="mt-3">Signals request human review. Repeated opponents alone do not establish misconduct. Candidate availability was not recorded.</p>
              <ul><li>Window: {detail.evidence.thresholds.windowDays} days.</li>
                <li>Forfeit pattern: at least {detail.evidence.thresholds.forfeitWins} wins and {detail.evidence.thresholds.pairWinBps / 100}% one-sided pair outcomes.</li>
                <li>Gain pattern: at least {detail.evidence.thresholds.minimumWins} wins, with {detail.evidence.thresholds.gainConcentrationBps / 100}% of positive gains from at most {detail.evidence.thresholds.maximumNewOpponents} opponents whose accounts were at most {detail.evidence.thresholds.newAccountDays} days old.</li>
                {detail.evidence.limitations.map((text, index) => <li key={index}>{text}</li>)}</ul>
              <p className="mt-3">Detector {detail.evidence.detectorVersion} · Evidence revision {detail.evidence.revision}</p>
            </details>
          </section>
          <section className="fair-play-section" aria-labelledby="fair-play-matches"><h2 id="fair-play-matches">Match evidence</h2>
            <p className="mb-4 text-xs text-slate-500">{fairPlayDate(detail.evidence.windowStart)} – {fairPlayDate(detail.evidence.windowEnd)}. Rating changes come from committed results.</p>
            {detail.evidence.truncated && <p className="fair-play-notice">This is a bounded evidence sample. Consider that limit when recording a finding.</p>}
            <div className="fair-play-table-wrap"><table className="fair-play-table"><caption className="sr-only">Completed ranked matches supporting this review</caption>
              <thead><tr><th scope="col">Match</th><th scope="col">Opponent</th><th scope="col">Outcome</th><th scope="col">Rating change</th></tr></thead>
              <tbody>{detail.evidence.matches.map(match => <tr key={match.matchId}>
                <td>{matchTools ? <Link className="fair-play-link" to={'/matches/' + encodeURIComponent(match.matchId)}>{fairPlayDate(match.completedAt)} ↗</Link> : fairPlayDate(match.completedAt)}<p className="mt-1 text-xs text-slate-500">{match.category}</p></td>
                <td><FairPlayProfileLink userId={match.opponentId} name={match.opponentDisplayName || match.opponentUsername || 'Player'} /><p className="mt-1 text-xs text-slate-500">Account age: {Math.floor(match.opponentAgeDays)} days at play</p></td>
                <td className="capitalize">{match.outcome}<p className="mt-1 text-xs text-slate-500">{match.reason.replaceAll('_', ' ')}</p></td>
                <td><strong>{match.actualGain > 0 ? '+' : ''}{match.actualGain}</strong> {match.ratingScope}<p className="mt-1 text-xs text-slate-500">{match.ratingScope === 'global' ? `${match.globalBefore} → ${match.globalAfter}` : `${match.topicBefore} → ${match.topicAfter}`}</p></td>
              </tr>)}</tbody>
            </table></div>
          </section>
          <section className="fair-play-section" aria-labelledby="fair-play-events"><h2 id="fair-play-events">Review history</h2>
            <ol className="divide-y divide-slate-100">{detail.events.map(event => <li key={event.id} className="space-y-2 py-3">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500"><strong>{event.actorName || 'Evidence scanner'} · {event.action.replaceAll('_', ' ')}</strong><time dateTime={event.createdAt}>{fairPlayDate(event.createdAt)}</time></div>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{event.reason}</p>
              <p className="text-xs text-slate-400">Evidence revision {event.evidenceRevision}</p>
            </li>)}</ol>
            {detail.eventsTruncated && <p className="text-xs text-slate-500">Recent events shown. The complete immutable history is retained.</p>}
          </section>
        </div>
        <aside className="operations-review-panel"><section className="fair-play-section !mt-0" aria-labelledby="fair-play-review"><h2 id="fair-play-review">Record a review</h2>
          <FairPlayReviewForm key={detail.case.id + ':' + admin?.userId} detail={detail} refreshing={query.isFetching} refreshFailed={!!query.error} refresh={() => void query.refetch()} />
        </section>
          {userTools && (hasCapability(admin?.capabilities, 'users.ban') || hasCapability(admin?.capabilities, 'users.adjust_mmr')) && <section className="fair-play-section"><h2>Account actions</h2>
            <p className="mb-3 text-sm leading-relaxed text-slate-600">Review account access or adjust global rating in the player account. Each action has its own reason and audit record.</p>
            <Link className="fair-play-link" to={'/users/' + encodeURIComponent(detail.case.userId)}>Open account controls ↗</Link>
            <details className="fair-play-rules mt-3"><summary>Case reference for the action reason</summary><p className="mt-2 break-all">Fair-play case {detail.case.id}</p></details>
          </section>}
        </aside>
      </div>
    </>}
  </div>;
}
