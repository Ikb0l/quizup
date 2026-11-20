import '../domains/operations/operations.css';
import { Link, useSearchParams } from 'react-router-dom';
import { useReportsQuery } from '../domains/reports/api';
import { reportKindLabels, statusLabels, type ReportStatus } from '../domains/reports/contracts';
import { Button, PageHeader, Select } from '../components/ui';
import { getErrorMessage } from '../lib/errors';
import { hasCapability } from '../lib/permissions';
import { useAdminAuthStore } from '../stores/authStore';

export default function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const kind = ['question', 'player', 'community_post', 'community_comment'].includes(params.get('kind') || '') ? params.get('kind')! : '';
  const requestedStatus = params.get('status');
  const status = requestedStatus === 'all' ? '' : requestedStatus && Object.hasOwn(statusLabels, requestedStatus) ? requestedStatus : 'pending';
  const query = useReportsQuery(kind, status);
  const admin = useAdminAuthStore(state => state.admin);
  const unique = new Map(query.data?.pages.flatMap(page => page.reports).map(report => [report.id, report]));
  const reports = [...unique.values()];
  const updateFilter = (key: string, value: string) => { const next = new URLSearchParams(params); next.set(key, value); setParams(next); };
  return <div className="page-shell operations-page">
    <PageHeader title="Reports" subtitle="Review questions, players, messages and community content" actions={hasCapability(admin?.capabilities, 'reports.configure') && <Link className="btn btn-secondary" to="/reports/reasons">Report reasons</Link>} />
    <nav aria-label="Report status" className="admin-tabs">
      <button type="button" aria-current={!status ? 'page' : undefined} onClick={() => updateFilter('status', 'all')}>All reports</button>
      {(Object.keys(statusLabels) as ReportStatus[]).map(value => <button key={value} type="button" aria-current={status === value ? 'page' : undefined} onClick={() => updateFilter('status', value)}>{statusLabels[value]}</button>)}
    </nav>
    <div className="operations-filter-bar flex flex-wrap items-end gap-4">
      <label className="grid gap-2 text-sm">Type<Select value={kind} onChange={event => updateFilter('kind', event.target.value)}><option value="">All types</option><option value="question">Questions</option><option value="player">Players</option><option value="community_post">Community posts</option><option value="community_comment">Community comments</option></Select></label>
      <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</Button>
    </div>
    {query.error && <div data-feedback="warning" role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{getErrorMessage(query.error)} <Button variant="ghost" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Retry</Button></div>}
    {query.isPending ? <p role="status">Loading reports…</p> : <>
      <p className="text-sm text-slate-600">{reports.length} of {query.data?.pages[0]?.total || 0} reports</p>
      {!reports.length && !query.error && <p className="py-12 text-center text-slate-600">No reports with these filters.</p>}
      <div className="operations-record-list">
        <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1fr)_140px_120px] gap-6 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
          <span>Report</span><span>Status</span><span>Received</span>
        </div>
        <ul className="divide-y divide-slate-100">{reports.map(report => <li key={report.id}>
          <Link to={'/reports/' + report.id} className="grid min-w-0 items-center gap-3 px-5 py-4 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-600 md:grid-cols-[minmax(0,1fr)_140px_120px] md:gap-6">
            <div className="min-w-0 space-y-1.5">
              <span className="text-xs font-medium text-slate-500">{report.messageId ? 'Message' : reportKindLabels[report.kind]} · {report.reasonLabels.en}</span>
              <h2 className="line-clamp-2 break-words text-sm font-semibold leading-relaxed text-slate-900">{report.subject}</h2>
              <p className="truncate text-xs text-slate-500">{report.reporterName} · #{report.id.slice(0, 8)}</p>
            </div>
            <span className={'w-fit rounded-full px-2.5 py-1 text-xs font-medium ' + (report.status === 'resolved' ? 'bg-emerald-50 text-emerald-800' : report.status === 'reviewing' ? 'bg-blue-50 text-blue-800' : report.status === 'pending' ? 'bg-amber-50 text-amber-900' : 'bg-slate-100 text-slate-700')}>{statusLabels[report.status]}</span>
            <div className="flex items-center justify-between gap-3"><time className="text-xs text-slate-500" dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}<span className="ml-2 md:ml-0 md:mt-1 md:block">{new Date(report.createdAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span></time><span aria-hidden="true" className="text-primary-600">→</span></div>
          </Link>
        </li>)}</ul>
      </div>
      {query.hasNextPage && !query.isFetchNextPageError && <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Loading…' : 'Load more reports'}</Button>}
    </>}
  </div>;
}
