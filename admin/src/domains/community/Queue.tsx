import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Input, Select } from '../../components/ui';
import { useCommunityRead } from './api';
import { hasPendingEdit, policySchema, queueFilters, queueSchema, statuses, type CommunityItem, type ReadRequest } from './contracts';
import { communityError } from './errors';
export function ItemStatus({ item }: { item: CommunityItem }) {
  return <span className="text-xs font-semibold capitalize">{item.status}{hasPendingEdit(item) && <span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-amber-900">Pending edit</span>}{item.pinned ? ' · Pinned' : ''}{item.locked ? ' · Locked' : ''}</span>;
}
function QueueResults({ filters }: { filters: ReadRequest }) {
  const [cursors, setCursors] = useState<string[]>([]); const cursor = cursors.at(-1);
  const query = useCommunityRead({ ...filters, limit: 25, ...(cursor ? { cursor } : {}) }, queueSchema);
  return <div className="space-y-4">
    <div className="flex items-center justify-between"><p className="text-sm text-slate-600">Page {cursors.length + 1} · up to 25 items</p><Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh queue</Button></div>
    {query.error && <div data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-4 text-amber-900">{communityError(query.error)} <Button variant="ghost" onClick={() => void query.refetch()}>Retry queue</Button></div>}
    {query.isPending && <p role="status">Loading community queue…</p>}
    {query.data && !query.data.items.length && <p className="py-10 text-center text-slate-600">No content matches these filters.</p>}
    <ul className="operations-record-list">{query.data?.items.map(item => <li key={item.contentType + item.id}>
      <Link to={`/community/${item.contentType}/${encodeURIComponent(item.id)}`} className="block space-y-2 p-5 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600">
        <div className="flex flex-wrap justify-between gap-2"><span className="text-xs text-slate-600">{item.topicName} · {item.contentType} · {item.author?.displayName || 'Deleted account'}</span><span className="flex items-center gap-4"><ItemStatus item={item} /><span aria-hidden="true" className="text-primary-600">→</span></span></div>
        {item.title && <h2 className="break-words font-semibold">{item.title}</h2>}<p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{item.body}</p>
        {item.images.length > 0 && <p className="text-xs font-medium text-primary-700">{item.images.length} {item.images.length === 1 ? 'photo' : 'photos'} to review</p>}<p className="text-xs text-slate-500">Revision {item.revision} · {new Date(item.createdAt).toLocaleString()}</p>
      </Link>
    </li>)}</ul>
    <div className="flex gap-3"><Button variant="secondary" disabled={!cursors.length || query.isFetching} onClick={() => setCursors(previous => previous.slice(0, -1))}>Previous page</Button><Button variant="secondary" disabled={!query.data?.nextCursor || query.isFetching} onClick={() => { if (query.data?.nextCursor) setCursors(previous => [...previous, query.data.nextCursor!]); }}>Next page</Button></div>
  </div>;
}
export function Queue() {
  const [params, setParams] = useSearchParams(); const filters = queueFilters(params);
  const policy = useCommunityRead({ view: 'policy' }, policySchema);
  const [search, setSearch] = useState(params.get('search') || ''); const [author, setAuthor] = useState(params.get('author') || '');
  const update = (name: string, value: string) => { const next = new URLSearchParams(params); if (value) next.set(name, value); else next.delete(name); setParams(next); };
  return <div className="space-y-5">
    <div className="grid gap-4 md:grid-cols-3">
      <label className="grid gap-2 text-sm">Content status<Select value={filters.status} onChange={event => update('status', event.target.value)}>{statuses.map(status => <option key={status} value={status}>{status === 'pending' ? 'Pending (new content and edits)' : status[0].toUpperCase() + status.slice(1)}</option>)}</Select></label>
      <label className="grid gap-2 text-sm">Content type<Select value={filters.targetType || ''} onChange={event => update('type', event.target.value)}><option value="">Posts and comments</option><option value="post">Posts</option><option value="comment">Comments</option></Select></label>
      <label className="grid gap-2 text-sm">Topic<Select value={filters.topicId || ''} onChange={event => update('topic', event.target.value)}><option value="">All topics</option>{policy.data?.topics.map(topic => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</Select></label>
    </div>
    {policy.error && <p data-feedback="warning" role="alert" className="text-sm text-amber-800">Topic filters unavailable. <Button variant="ghost" onClick={() => void policy.refetch()}>Retry topics</Button></p>}
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); const next = new URLSearchParams(params); if (search.trim()) next.set('search', search.trim()); else next.delete('search'); if (author.trim()) next.set('author', author.trim()); else next.delete('author'); setParams(next); }}>
      <label className="grid flex-1 gap-2 text-sm">Search content<Input type="search" maxLength={200} value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label className="grid flex-1 gap-2 text-sm">Author account ID<Input placeholder="Account UUID" pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" value={author} onChange={event => setAuthor(event.target.value)} /></label>
      <Button type="submit" variant="secondary">Apply filters</Button>
      <Button type="button" variant="ghost" onClick={() => { setSearch(''); setAuthor(''); setParams({ tab: 'queue' }); }}>Clear filters</Button>
    </form>
    <QueueResults key={JSON.stringify(filters)} filters={filters} />
  </div>;
}
