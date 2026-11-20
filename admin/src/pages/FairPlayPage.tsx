import '../domains/operations/operations.css';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, PageHeader, Select } from '../components/ui';
import { useFairPlayList } from '../domains/fairPlay/api';
import { fairPlayStatusLabels, fairPlayStatusSchema } from '../domains/fairPlay/contracts';
import { FairPlayHealthLine, FairPlayStatus } from '../domains/fairPlay/components';
import { fairPlayDate } from '../domains/fairPlay/format';
import { getErrorMessage } from '../lib/errors';
import { useAdminAuthStore } from '../stores/authStore';

export default function FairPlayPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('status'), parsed = fairPlayStatusSchema.safeParse(requested);
  const status = requested === 'all' ? undefined : parsed.success ? parsed.data : 'open';
  const query = useFairPlayList(status), admin = useAdminAuthStore(state => state.admin);
  const items = [...new Map(query.data?.pages.flatMap(page => page.items).map(item => [item.id, item])).values()];
  const health = query.data?.pages[0]?.health;
  const search = params.toString();
  return <div className="page-shell operations-page">
    <PageHeader title="Fair play" subtitle="Review ranked patterns and record evidence-based findings" />
    <p className="text-sm text-slate-600">Flags do not affect play. Any account or rating action requires a separate review.</p>
    <div className="flex flex-wrap items-end gap-4">
      <label className="grid gap-2 text-sm">Status<Select aria-label="Status" value={status || 'all'} onChange={event => {
        const next = new URLSearchParams(params); next.set('status', event.target.value); setParams(next);
      }}><option value="all">All statuses</option>{Object.entries(fairPlayStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></label>
      <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh queue</Button>
    </div>
    {health && <FairPlayHealthLine health={health} />}
    {query.error && <div data-feedback="notice" role="alert" className="fair-play-notice">{getErrorMessage(query.error)}{' '}
      <Button variant="ghost" disabled={query.isFetching} onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Retry</Button>
    </div>}
    {query.isPending ? <p role="status">Loading review queue…</p> : <>
      {!items.length && !query.error && <p className="py-10 text-sm text-slate-600">No cases with this status.{health?.stale ? ' Evidence collection is behind.' : ''}</p>}
      <ul aria-label="Fair-play cases">{items.map(item => <li key={item.id}>
        <Link className="fair-play-row" to={'/fair-play/' + encodeURIComponent(item.id) + (search ? '?' + search : '')}>
          <div className="min-w-0 space-y-1"><strong className="block break-words text-sm text-slate-900">{item.displayName || item.username || 'Player'}</strong>
            <p className="break-words text-sm text-slate-600">{item.reasonSummary}</p>
            <p className="text-xs text-slate-500">{item.matchCount} matches · {item.priority === 'high' ? 'Higher priority' : 'Review requested'}</p></div>
          <div className="fair-play-row-meta space-y-2"><FairPlayStatus item={item} /><p className="text-xs text-slate-500">{!item.assignedTo ? 'Unassigned' : item.assignedTo === admin?.userId ? 'Assigned to you' : item.assignedName || 'Assigned reviewer'}</p></div>
          <time className="fair-play-row-meta text-xs text-slate-500" dateTime={item.updatedAt}>Updated {fairPlayDate(item.updatedAt)}</time>
          <span aria-hidden="true" className="fair-play-row-arrow text-lg text-indigo-600">→</span>
        </Link>
      </li>)}</ul>
      {query.hasNextPage && <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Loading…' : 'Load more cases'}</Button>}
    </>}
  </div>;
}
