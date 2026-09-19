import { useAuthStore } from '../../stores/authStore';
import { createCommunityWriteRetry } from '../../lib/community-write-retry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useProfileImage } from '../../hooks/useProfileImage';
import { useCommunityStore, communityError } from '../../stores/communityStore';
import { useReportStore } from '../../stores/reportStore';
import { openCommunity, communityPostPath, openTopicCommunity } from '../../lib/community-navigation';
import type { CommunityAuthor, CommunityConfig, CommunityPost, CommunityComment, CommunityReaction, CommunityWriteRequest } from '../../shared/types/community';
import { ChevronRightIcon } from '../ui/Icons';
import { CommunityGallery, CommunityIcon } from './CommunityMedia';
import '../../styles/community.css';

export function CommunityEntry({ path = '', label = 'title' }: { path?: string; label?: string }) {
  const { t } = useTranslation();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  return config.data?.enabled ? <button className="community-entry" onClick={() => openCommunity(path)}><span>{t('community.' + label)}</span><ChevronRightIcon size={19} /></button> : null;
}
export function CommunityError({ code, retry }: { code?: string | null; retry?: () => void }) {
  const { t } = useTranslation();
  if (!code) return null;
  return <div className="community-notice" role="alert">{t('community.errors.' + code.split(':')[0], { seconds: code.split(':')[1] || '' })}{retry && <button type="button" onClick={retry}>{t('common.retry')}</button>}</div>;
}
export function CommunityAuthorLine({ author, date, onOpenPlayer }: { author: CommunityAuthor | null; date?: string; onOpenPlayer: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const { src } = useProfileImage(author?.avatarUrl);
  return <div className="community-byline"><button disabled={!author} onClick={() => author && onOpenPlayer(author.userId)} className="community-author">
    <span className="community-avatar">{src ? <img src={src} alt="" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} /> : (author?.displayName || '?').slice(0,1)}</span>
    <strong>{author?.displayName || t('community.unavailableAuthor')}</strong></button>
    {date && <time dateTime={date}>{new Date(date).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' })}</time>}
  </div>;
}
export function CommunityStatus({ item }: { item: CommunityPost | CommunityComment }) {
  const { t } = useTranslation();
  return <>{item.status !== 'published' && <p className="community-status" role="status">{t('community.status.' + item.status)}{item.moderationReason && ': ' + item.moderationReason}</p>}
    {item.pendingRevision && <p className="community-status">{t('community.pendingRevision')}</p>}
    {item.editedAt && <small className="community-muted">{t('community.edited')}</small>}</>;
}
export function CommunityActions({ item, type, onEdit, onDeleted, onReply }: { item: CommunityPost | CommunityComment; type: 'post' | 'comment'; onEdit?: () => void; onDeleted?: () => void; onReply?: () => void }) {
  const { t } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const [retry] = useState(createCommunityWriteRetry);
  const [failedIntent, setFailedIntent] = useState<Omit<CommunityWriteRequest, 'requestId'> | null>(null);
  const ownContent = !!ownerId && item.authorId === ownerId;
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [confirm, setConfirm] = useState(false);
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const writable = !!config.data?.writeEnabled && !!config.data.actor.canWrite;
  const post = type === 'post' ? item as CommunityPost : null;
  async function act(request: Omit<CommunityWriteRequest, 'requestId'>) {
    if (busy || !ownerId) return; setBusy(true); setError(null);
    const prepared = retry.prepare(ownerId, request);
    try { await useCommunityStore.getState().write(prepared); retry.complete(ownerId, prepared); setFailedIntent(null); if (request.operation === 'post_delete' || request.operation === 'comment_delete') onDeleted?.(); }
    catch (e) { setFailedIntent(request); setError(communityError(e)); } finally { setBusy(false); setConfirm(false); }
  }
  const base = { targetType: type, targetId: item.id };
  return <><div className="community-actions">
    <button className="community-like" aria-label={t('community.like')} title={t('community.like')} aria-pressed={item.myReaction === 'like'} disabled={busy || !writable || !item.canInteract} onClick={() => void act({ ...base, operation: 'reaction', reaction: item.myReaction === 'like' ? null : 'like' })}><CommunityIcon name="heart" /><span>{item.reactionCounts.like || ''}</span></button>
    {post && <button aria-label={t('community.comments', { count: post.commentCount })} title={t('community.comments', { count: post.commentCount })} onClick={() => openCommunity(communityPostPath(post.id))}><CommunityIcon name="comment" /><span>{post.commentCount || ''}</span></button>}
    {(['helpful', 'celebrate'] as CommunityReaction[]).map(reaction => <button className="community-extra-reaction" key={reaction} aria-label={t('community.' + reaction)} title={t('community.' + reaction)} aria-pressed={item.myReaction === reaction} disabled={busy || !writable || !item.canInteract} onClick={() => void act({ ...base, operation: 'reaction', reaction: item.myReaction === reaction ? null : reaction })}><span aria-hidden="true">{reaction === 'helpful' ? '✧' : '☆'}</span><span>{item.reactionCounts[reaction] || ''}</span></button>)}
    {onReply && <button className="community-reply-action" disabled={!writable || !item.canInteract} onClick={onReply}>{t('community.reply')}</button>}
    {post && <button className="community-bookmark" aria-label={t(post.bookmarked ? 'community.saved' : 'community.save')} title={t(post.bookmarked ? 'community.saved' : 'community.save')} aria-pressed={post.bookmarked} disabled={busy} onClick={() => void act({ ...base, operation: 'bookmark', value: !post.bookmarked })}><CommunityIcon name="bookmark" /></button>}
    <details className="community-menu"><summary aria-label={t('community.more')}>•••</summary><div>
      {item.canEdit && onEdit && <button disabled={busy || !writable} onClick={onEdit}>{t('community.edit')}</button>}
      {item.canDelete && <button disabled={busy} onClick={() => setConfirm(true)}>{t('community.delete')}</button>}
      {post && <><button disabled={busy} onClick={() => void act({ ...base, operation: 'hide', value: true })}>{t('community.hide')}</button><button disabled={busy} onClick={() => void act({ operation: 'mute_topic', topicId: post.topicId, value: true })}>{t('community.muteTopic')}</button></>}
      {item.authorId && !ownContent && <button disabled={busy} onClick={() => void act({ operation: 'mute_author', targetId: item.authorId!, value: true })}>{t('community.muteAuthor')}</button>}
      {!ownContent && <button disabled={busy} onClick={() => void useReportStore.getState().open({ kind: type === 'post' ? 'community_post' : 'community_comment', targetId: item.id, subject: post?.title || item.body.slice(0,100) })}>{t('community.report')}</button>}
    </div></details>
  </div>{confirm && <div className="community-notice" role="alert"><p>{t('community.deleteConfirm')}</p><button disabled={busy} onClick={() => void act({ ...base, operation: type === 'post' ? 'post_delete' : 'comment_delete', expectedRevision: item.revision })}>{t('community.delete')}</button><button disabled={busy} onClick={() => setConfirm(false)}>{t('common.cancel')}</button></div>}<CommunityError code={error} retry={failedIntent && error === 'COMMUNITY_FAILED' ? () => void act(failedIntent) : undefined} /></>;
}
export function CommunityPostRow({ post, onOpenPlayer, detail = false, onDeleted }: { post: CommunityPost; onOpenPlayer: (id: string) => void; detail?: boolean; onDeleted?: () => void }) {
  const { t } = useTranslation();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const topic = config.data?.topics.find(topic => topic.id === post.topicId || topic.key === post.topicId);
  return <article className={'community-post' + (detail ? ' community-post--detail' : '') + (post.images?.length ? ' community-post--photo' : '')}>
    <div className="community-post-header"><CommunityAuthorLine author={post.author} date={post.createdAt} onOpenPlayer={onOpenPlayer} />
    <div className="community-post__topic"><button onClick={() => topic ? openTopicCommunity(topic.key) : openCommunity('topic/' + encodeURIComponent(post.topicId))}>{post.topicName}</button>{post.pinned && <span>{t('community.pinned')}</span>}{post.locked && <span>{t('community.locked')}</span>}</div></div>
    <CommunityGallery key={(post.images || []).map(image => image.id).join(':')} images={post.images || []} />
    <CommunityActions item={post} type="post" onEdit={() => openCommunity('posts/' + encodeURIComponent(post.id) + '/edit')} onDeleted={onDeleted} />
    {post.title && (detail ? <h1 dir="auto">{post.title}</h1> : <h2><button dir="auto" onClick={() => openCommunity(communityPostPath(post.id))}>{post.title}</button></h2>)}
    {post.body && <p dir="auto" className={detail ? 'community-body' : 'community-excerpt'}>{post.body}</p>}
    {!detail && (post.body.length > 120 || post.body.includes('\n')) && <button className="community-caption-more" onClick={() => openCommunity(communityPostPath(post.id))}>{t('community.readMore')}</button>}
    <CommunityStatus item={post} />
    {!detail && <button className="community-comments-link" onClick={() => openCommunity(communityPostPath(post.id))}>{post.commentCount ? t('community.viewComments', { count: post.commentCount }) : t('community.addComment')}</button>}
  </article>;
}
