import '../domains/operations/operations.css';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReportReasonsQuery, useSaveReportReasonMutation } from '../domains/reports/api';
import { reportKindLabels, type ReportReason } from '../domains/reports/contracts';
import { Button, Input, PageHeader, Select } from '../components/ui';
import Modal from '../components/Modal';
import { getErrorMessage } from '../lib/errors';

export default function ReportReasonsPage() {
  const [params, setParams] = useSearchParams();
  const kinds = ['question', 'player', 'community_post', 'community_comment'] as const;
  const kind = kinds.find(value => value === params.get('kind')) || 'question';
  const query = useReportReasonsQuery();
  const mutation = useSaveReportReasonMutation();
  const [draft, setDraft] = useState<ReportReason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const edit = (reason: ReportReason) => { setDraft({ ...reason }); setError(null); };
  return <div className="page-shell operations-page">
    <PageHeader title="Report reasons" subtitle="Labels are shown in the player’s language. Existing reports keep their original labels."
      actions={<Link className="btn btn-secondary" to="/reports">Back to reports</Link>} />
    <div className="flex flex-wrap gap-3">
      <Button onClick={() => edit({ kind, code: '', labelEn: '', labelUz: '', enabled: true, sortOrder: 50, version: 0 })}>Add reason</Button>
      <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh reasons</Button>
    </div>
    <nav className="admin-tabs" aria-label="Report reason types">{kinds.map(value => <button type="button" key={value} aria-current={kind === value ? 'page' : undefined} onClick={() => { const next = new URLSearchParams(params); next.set('kind', value); setParams(next); }}>{reportKindLabels[value]}</button>)}</nav>
    {query.error && <p data-feedback="notice" role="alert" className="text-sm text-red-700">{getErrorMessage(query.error, 'Refresh to load report reasons.')}</p>}
    {query.isPending ? <p role="status">Loading reasons…</p> : <section className="operations-section">
      <h2 className="mb-4 text-lg font-semibold">{reportKindLabels[kind]}</h2>
      <ul className="divide-y divide-slate-200">{query.data?.reasons.filter(reason => reason.kind === kind).map(reason => <li key={reason.code} className="flex items-center justify-between gap-4 py-4">
        <div className="min-w-0 break-words"><strong className="block text-sm">{reason.labelEn}</strong><p className="mt-1 text-sm text-slate-600">{reason.labelUz}</p><p className="mt-2 text-xs text-slate-600">{reason.enabled ? 'Enabled' : 'Disabled'} · Order {reason.sortOrder}</p></div>
        <Button variant="secondary" size="sm" aria-label={'Edit ' + reason.labelEn} onClick={() => edit(reason)}>Edit</Button>
      </li>)}</ul>
      {!query.error && !query.data?.reasons.some(reason => reason.kind === kind) && <p className="py-8 text-sm text-slate-500">No reasons configured for this report type.</p>}
    </section>}
    {draft && <Modal open ariaLabel={draft.version ? 'Edit report reason' : 'Add report reason'} onClose={() => { if (!mutation.isPending) setDraft(null); }}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
      <h2 className="mb-5 text-xl font-semibold">{draft.version ? 'Edit report reason' : 'Add report reason'}</h2>
      <form className="space-y-4" onSubmit={async event => {
        event.preventDefault(); if (saving.current) return;
        saving.current = true; setError(null);
        try { await mutation.mutateAsync(draft); setDraft(null); }
        catch (failure) { setError(getErrorMessage(failure, 'Couldn’t save this report reason.')); }
        finally { saving.current = false; }
      }}>
        <label className="grid gap-2 text-sm">Report type<Select disabled={!!draft.version || mutation.isPending} value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as ReportReason['kind'] })}><option value="question">Question</option><option value="player">Player</option><option value="community_post">Community post</option><option value="community_comment">Community comment</option></Select></label>
        <label className="grid gap-2 text-sm">Reason code<Input required disabled={!!draft.version || mutation.isPending} pattern="[a-z][a-z0-9_]{0,39}" maxLength={40} value={draft.code} onChange={event => setDraft({ ...draft, code: event.target.value })} /></label>
        <label className="grid gap-2 text-sm">English label<Input required maxLength={100} disabled={mutation.isPending} value={draft.labelEn} onChange={event => setDraft({ ...draft, labelEn: event.target.value })} /></label>
        <label className="grid gap-2 text-sm">Uzbek label<Input required maxLength={100} disabled={mutation.isPending} value={draft.labelUz} onChange={event => setDraft({ ...draft, labelUz: event.target.value })} /></label>
        <label className="grid gap-2 text-sm">Display order<Input required type="number" min={0} max={1000} step={1} disabled={mutation.isPending} value={draft.sortOrder} onChange={event => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /></label>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" disabled={mutation.isPending} checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Enabled for new reports</label>
        {error && <p data-feedback="notice" role="alert" className="break-words text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-3"><Button type="submit" loading={mutation.isPending}>Save reason</Button><Button type="button" variant="secondary" disabled={mutation.isPending} onClick={() => setDraft(null)}>Cancel</Button></div>
      </form>
      </div>
    </Modal>}
  </div>;
}
