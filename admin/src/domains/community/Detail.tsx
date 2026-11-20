import { CommunityPhotos } from './Photos';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Section, Select } from '../../components/ui';
import { useRBAC } from '../../hooks/useRBAC';
import { useCommunityRead } from './api';
import { detailSchema, hasPendingEdit, moderationDecisions, type CommunityDetail, type CommunityItem, type WriteRequest } from './contracts';
import { ActionForm } from './ActionForm';
import { communityError } from './errors';
import { ItemStatus } from './Queue';
function Moderation({ item: latestItem, reload }: { item: CommunityItem; reload: () => Promise<CommunityDetail> }) {
  const [reviewedRevision, setReviewedRevision] = useState(latestItem.revision);
  const item = latestItem;
  const changed = reviewedRevision !== item.revision;
  const adopt = async () => { const latest = await reload(); setReviewedRevision(latest.item.revision); return latest; };
  const { can } = useRBAC(); const options = moderationDecisions(item);
  const [selected, setSelected] = useState<WriteRequest['decision']>(options[0]);
  const decision = options.includes(selected!) ? selected : options[0];
  return <Section title="Moderation" subtitle="Every change records your identity and reason in the audit trail.">
    {changed && <p data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-3 text-sm">A newer content revision is available. Review it before acting. <Button variant="ghost" onClick={() => setReviewedRevision(latestItem.revision)}>Use latest content revision</Button></p>}
    <fieldset disabled={changed} className="space-y-4">
    {item.moderationReason && <p className="whitespace-pre-wrap break-words text-sm">Last reason: {item.moderationReason}</p>}
    {!can('community.moderate') ? <p className="text-sm text-slate-600">You can view this content but cannot moderate it.</p> : !options.length ? <p>This item cannot be moderated.</p> : <>
      <label className="grid gap-2 text-sm">Decision<Select value={decision} onChange={event => setSelected(event.target.value as WriteRequest['decision'])}>{options.map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}{hasPendingEdit(item) && (value === 'approve' || value === 'reject') ? ' pending edit' : ''}</option>)}</Select></label>
      {hasPendingEdit(item) && <p className="text-sm text-slate-600">The published version remains visible while this edit awaits approval. Rejecting the edit keeps the published version.</p>}
      <ActionForm key={decision} draft={{ operation: 'moderate', targetType: item.contentType, targetId: item.id, expectedRevision: reviewedRevision, decision }} label={(decision || 'Review').replace(/^./, value => value.toUpperCase())} allowed={can('community.moderate')} reload={adopt} onDone={result => setReviewedRevision(result.revision)} />
    </>}
    {item.contentType === 'post' && item.status === 'published' && can('community.moderate') && <div className="space-y-5 border-t border-slate-200 pt-4">
      <p className="text-sm text-slate-600">Up to three posts can be pinned in a topic. Locking prevents new comments.</p>
      <ActionForm draft={{ operation: 'pin', targetType: 'post', targetId: item.id, expectedRevision: reviewedRevision, value: !item.pinned }} label={item.pinned ? 'Unpin post' : 'Pin post'} allowed={can('community.moderate')} reload={adopt} onDone={result => setReviewedRevision(result.revision)} />
      <ActionForm draft={{ operation: 'lock', targetType: 'post', targetId: item.id, expectedRevision: reviewedRevision, value: !item.locked }} label={item.locked ? 'Unlock comments' : 'Lock comments'} allowed={can('community.moderate')} reload={adopt} onDone={result => setReviewedRevision(result.revision)} />
    </div>}
    </fieldset>
  </Section>;
}
export function Detail({ targetType, targetId }: { targetType: 'post' | 'comment'; targetId: string }) {
  const query = useCommunityRead({ view: 'detail', targetType, targetId }, detailSchema); const detail = query.data;
  const reload = async () => { const result = await query.refetch(); if (result.error) throw result.error; if (!result.data) throw new Error('Content unavailable'); return result.data; };
  return <div className="space-y-5">
    <div className="flex gap-3"><Link className="btn btn-secondary" to="/community">Back to queue</Link><Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh item</Button></div>
    {query.error && <p data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-4 text-amber-900">{communityError(query.error)}</p>}
    {!detail ? <p role="status">{query.isPending ? 'Loading content and history…' : 'Content unavailable.'}</p> : <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
      <div className="min-w-0 space-y-5">
        <Section title={hasPendingEdit(detail.item) ? 'Pending edit — proposed content' : 'Current content'}>
          <ItemStatus item={detail.item} /><p className="text-sm text-slate-600">{detail.item.topicName} · {detail.item.language} · Revision {detail.item.revision}</p>
          <p className="text-sm">By {detail.item.authorId ? <Link className="text-primary-700 underline" to={'/users/' + encodeURIComponent(detail.item.authorId)}>{detail.item.author?.displayName || detail.item.authorId}</Link> : 'Deleted account'}</p>
          <h2 className="whitespace-pre-wrap break-words font-semibold">{detail.item.title}</h2><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{detail.item.body}</p>
          <CommunityPhotos images={detail.item.images} /><p className="text-xs text-slate-500">Created {new Date(detail.item.createdAt).toLocaleString()}{detail.item.editedAt && ` · Edited ${new Date(detail.item.editedAt).toLocaleString()}`}</p>
          {detail.item.postId && <Link className="text-sm text-primary-700 underline" to={'/community/post/' + encodeURIComponent(detail.item.postId)}>Open parent post</Link>}
        </Section>
        {hasPendingEdit(detail.item) && <Section title="Currently published version" subtitle="This is the content readers continue to see until approval."><h3 className="whitespace-pre-wrap break-words font-semibold">{detail.item.publishedTitle || ''}</h3><p className="whitespace-pre-wrap break-words text-sm">{detail.item.publishedBody ?? 'No published version.'}</p><CommunityPhotos images={detail.item.publishedImages} /></Section>}
        <Section title="Immutable revision history"><div className="max-h-[36rem] space-y-3 overflow-auto">{!detail.revisions.length && <p className="text-sm text-slate-600">No earlier revisions.</p>}{detail.revisions.map(revision => <details key={revision.revision} className="rounded-lg border border-slate-200 p-3"><summary className="cursor-pointer text-sm">Revision {revision.revision} · {new Date(revision.createdAt).toLocaleString()} · {revision.language}</summary><h3 className="mt-3 whitespace-pre-wrap break-words font-semibold">{revision.title}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm">{revision.body}</p><CommunityPhotos images={revision.images} /></details>)}</div></Section>
        <Section title="Audit trail"><ol className="max-h-96 space-y-4 overflow-auto">{detail.audit.map((entry, index) => <li key={index} className="border-l-2 border-slate-200 pl-3 text-sm"><strong>{entry.operation}</strong><p className="whitespace-pre-wrap break-words">{entry.reason}</p><p className="break-words text-xs text-slate-500">{new Date(entry.createdAt).toLocaleString()} · {entry.actorId || 'System'}</p></li>)}</ol>{!detail.audit.length && <p className="text-sm text-slate-600">No moderation actions recorded.</p>}</Section>
      </div>
      <div className="operations-review-panel space-y-5"><Moderation item={detail.item} reload={reload} /><Section title="Related reports">{!detail.reports.length && <p className="text-sm text-slate-600">No reports for this content.</p>}<ul className="space-y-3">{detail.reports.map(report => <li key={report.id}><Link className="block border-b border-slate-200 py-3 text-sm hover:bg-slate-50" to={'/reports/' + encodeURIComponent(report.id)}><strong>{report.reasonCode} · {report.status}</strong><p className="line-clamp-3 whitespace-pre-wrap break-words">{report.note || 'No note'}</p><time className="text-xs text-slate-500">{new Date(report.createdAt).toLocaleString()}</time></Link></li>)}</ul></Section></div>
    </div>}
  </div>;
}
