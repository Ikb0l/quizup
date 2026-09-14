import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useRBAC } from '../hooks/useRBAC';
import { useProgressionOverview, useProgressionMutation, progressionRequestId } from '../domains/progression/api';
import { Card, Details, ErrorBanner, Stat, Time, buttonClass, inputClass, secondaryClass } from '../domains/progression/components';
import ProgressionRules from '../domains/progression/Rules';
import ProgressionPlayer from '../domains/progression/Player';
import ProgressionQueue from '../domains/progression/Queue';
import type { Overview } from '../domains/progression/contracts';

const tabs = ['overview', 'rules', 'players', 'recovery', 'diagnostics'] as const;
export default function ProgressionPage() {
  const { can } = useRBAC();
  const [params, setParams] = useSearchParams();
  const tab = tabs.find(t => t === params.get('tab')) || 'overview';
  const overview = useProgressionOverview(can('progression.view'));
  return <div className="space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold text-slate-900">Player progression</h1><p className="mt-1 text-sm text-slate-600">XP, levels, achievements and reward operations.</p></div>
      <button className={buttonClass} onClick={() => void overview.refetch()} disabled={overview.isFetching}>Refresh</button></header>
    <nav aria-label="Progression sections" className="flex gap-2 overflow-x-auto border-b border-slate-200 pb-2">{tabs.map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} className={`min-h-11 whitespace-nowrap rounded-lg px-4 text-sm capitalize ${tab === t ? 'bg-primary-600 text-white' : 'bg-white text-slate-600'}`} onClick={() => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next); }}>{t}</button>)}</nav>
    <ErrorBanner error={overview.error} />
    {overview.isLoading && <p role="status">Loading progression controls…</p>}
    {overview.data && <>
      {tab === 'overview' && <OverviewPanel data={overview.data} />}
      {tab === 'rules' && <ProgressionRules data={overview.data} canConfigure={can('progression.configure')} />}
      {tab === 'players' && <ProgressionPlayer canCorrect={can('progression.correct')} />}
      {tab === 'recovery' && <ProgressionQueue canRetry={can('progression.reconcile')} canCorrect={can('progression.correct')} />}
      {tab === 'diagnostics' && <DiagnosticsPanel data={overview.data} canReconcile={can('progression.reconcile')} />}
    </>}
  </div>;
}
function OverviewPanel({ data }: { data: Overview }) {
  const c = data.control; const m = data.metrics;
  return <div className="space-y-6">
    <Card title="Current release"><div className="grid gap-3 sm:grid-cols-2"><p>Epoch <strong>{c.epochId}</strong></p><p>Revision <strong>{c.revision}</strong></p><p>Rules <strong>{c.rulesVersion}</strong></p><p>Catalogue <strong>{c.catalogueVersion}</strong></p><p>Starts <Time value={c.startsAt} /></p><p>Eligible cohort: {c.cohortPercent}%</p></div>{c.scheduled && <p className="rounded-lg bg-amber-50 p-3 text-sm">Scheduled: {c.scheduled.rulesVersion} / {c.scheduled.catalogueVersion} at <Time value={c.scheduled.activatesAt} /></p>}
      <div className="flex flex-wrap gap-2">{(['captureEnabled', 'applyEnabled', 'uiEnabled', 'notificationsEnabled'] as const).map(key => <span key={key} className={`rounded-full px-3 py-1 text-xs ${c[key] ? 'bg-green-100 text-green-900' : 'bg-slate-100 text-slate-700'}`}>{key.replace('Enabled', '').replace('ui', 'Player UI')}: {c[key] ? 'on' : 'off'}</span>)}</div>
    </Card>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Stat label="Enrolled players" value={m.players} /><Stat label="Lifetime XP awarded" value={m.totalXp} /><Stat label="Pending sources" value={m.pending} /><Stat label="Operator review" value={m.reviewRequired} /><Stat label="Oldest pending" value={m.oldestPendingSeconds === null ? 'None' : `${m.oldestPendingSeconds}s`} /><Stat label="Failed attempts" value={m.failedAttempts} /><Stat label="Corrections in 24 hours" value={m.corrections24h} /><Stat label="Undelivered notifications" value={m.outboxPending} /></div>
    <Card title="Awarded XP by mode">{data.modes.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="py-2">Mode</th><th>Applied sources</th><th>Overall XP</th></tr></thead><tbody>{data.modes.map(m => <tr key={m.mode} className="border-t border-slate-100"><td className="py-3">{m.mode.replaceAll('_', ' ')}</td><td>{m.sources.toLocaleString()}</td><td>{m.xp.toLocaleString()}</td></tr>)}</tbody></table></div> : <p className="text-sm text-slate-500">No awards have been applied in this epoch.</p>}</Card>
    <Card title="Published releases"><ul className="space-y-3 text-sm">{data.releases.map(r => <li key={`${r.rulesVersion}/${r.catalogueVersion}`} className="border-b border-slate-100 pb-3"><strong>{r.rulesVersion} / {r.catalogueVersion}</strong><p>Published <Time value={r.publishedAt} /> · Activates <Time value={r.activatesAt} /></p><p className="break-all text-xs text-slate-500">{r.hash}</p></li>)}</ul></Card>
  </div>;
}
function DiagnosticsPanel({ data, canReconcile }: { data: Overview; canReconcile: boolean }) {
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState(progressionRequestId);
  const reconcile = useProgressionMutation('reconcile');
  const [cursor, setCursor] = useState<string>();
  const diagnostics = useProgressionOverview(true, cursor);
  const d = (diagnostics.data || data).diagnostics;
  const lastRunAt = typeof d.runner?.lastRunAt === 'string' ? new Date(d.runner.lastRunAt).getTime() : null;
  const staleRunner = lastRunAt === null || !Number.isFinite(lastRunAt) || diagnostics.dataUpdatedAt - lastRunAt > 60_000;
  return <div className="space-y-6"><Card title="Accounting integrity">
    <p className="text-sm text-slate-600">This bounded check examines {d.checkedAccounts} accounts ordered by player ID. Continue through the pages to inspect the full epoch. Each page compares its snapshot and ledger in one database statement.</p>
    <div className="grid gap-3 sm:grid-cols-3"><Stat label="Snapshot / ledger mismatches" value={d.mismatches.length} /><Stat label="Missing receipts" value={d.missingReceipts} /><Stat label="Unsupported source versions" value={d.unsupportedVersions} /></div>
    <ErrorBanner error={diagnostics.error} />
    <div className="flex gap-3">{cursor && <button className={secondaryClass} disabled={diagnostics.isFetching} onClick={() => setCursor(undefined)}>First accounts</button>}{d.nextCursor && <button className={secondaryClass} disabled={diagnostics.isFetching} onClick={() => setCursor(d.nextCursor || undefined)}>Next 100 accounts</button>}</div>
    {d.mismatches.map(m => <p key={m.userId} className="break-all text-sm text-red-800">{m.userId}: snapshot {m.xp}, ledger {m.ledgerXp}</p>)}
    <p className="text-sm text-slate-600">A mismatch requires an evidence-based correction or replay investigation. Queue reconciliation processes pending awards and does not overwrite totals.</p>
  </Card><Card title="Recovery runner">{staleRunner && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No recent runner heartbeat. Automatic recovery needs a heartbeat at least every 60 seconds.</p>}{d.runner ? <Details value={d.runner} /> : <p>No runner heartbeat has been recorded.</p>}</Card>
    {canReconcile && <Card title="Run bounded queue reconciliation"><p className="text-sm text-slate-600">Process up to 25 pending sources, preserving each source's original rules and per-player order. Repeated requests cannot grant the same source twice.</p>
      <label className="block text-sm font-medium">Operational reason<textarea className={`${inputClass} mt-1`} value={reason} onChange={e => { setReason(e.target.value); setRequestId(progressionRequestId()); }} maxLength={1000} /></label>
      <ErrorBanner error={reconcile.error} /><button className={buttonClass} disabled={reason.trim().length < 5 || reconcile.isPending} onClick={() => void reconcile.mutateAsync({ requestId, reason, limit: 25 }).catch(() => undefined)}>{reconcile.isPending ? 'Processing…' : 'Process pending sources'}</button>
      {reconcile.data && <div role="status"><Details value={reconcile.data} /></div>}
    </Card>}
  </div>;
}
