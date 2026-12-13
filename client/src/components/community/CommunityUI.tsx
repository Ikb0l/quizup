import { useAccent } from '../../hooks/useAccent';
import { useTranslation } from 'react-i18next';
import { communityErrorText } from '../../lib/player-feedback';
import { memo } from 'react';
import { VectorMotion } from '../ui/VectorMotion';
import { FeedIcon, ChevronRightIcon } from '../ui/Icons';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useCommunityAction } from '../../hooks/useCommunityAction';
import { CommunityContentMenu } from './CommunityContentMenu';
import { useProfileImage } from '../../hooks/useProfileImage';
import { openCommunity, communityPostPath, openTopicCommunity } from '../../lib/community-navigation';
import type { CommunityAuthor, CommunityConfig, CommunityPost, CommunityComment } from '../../shared/types/community';
import { CommunityGallery, CommunityIcon } from './CommunityMedia';
import '../../styles/community.css';

export function CommunityEntry({ path = '', label = 'title', compact = false }: { path?: string; label?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  return config.data?.enabled ? <button className={'community-entry' + (compact ? ' profile-shortcut' : '')} onClick={() => openCommunity(path)}>{compact && <FeedIcon size={20} aria-hidden="true" />}<span>{t('community.' + label)}</span>{compact && <ChevronRightIcon size={18} aria-hidden="true" />}</button> : null;
}
export function CommunityError({ code, retry }: { code?: string | null; retry?: () => void }) {
  const { t } = useTranslation();
  if (!code) return null;
  return <div className="community-notice" data-feedback="notice" role="alert">{communityErrorText(t, code)}{retry && <button type="button" onClick={retry}>{t('common.retry')}</button>}</div>;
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
export function CommunityActions({ item, type, onReply }: { item: CommunityPost | CommunityComment; type: 'post' | 'comment'; onReply?: () => void }) {
  const { t } = useTranslation();
  const { act, busy, error, failedIntent } = useCommunityAction();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const writable = !!config.data?.writeEnabled && !!config.data.actor.canWrite;
  const accent = useAccent();
  const post = type === 'post' ? item as CommunityPost : null;
  const base = { targetType: type, targetId: item.id };
  return <><div className="community-actions" aria-busy={busy || undefined}>
    <button className="community-like" aria-label={t('community.like')} title={t('community.like')} aria-pressed={item.myReaction === 'like'} disabled={!writable || !item.canInteract} aria-disabled={busy || undefined} onClick={() => void act({ ...base, operation: 'reaction', reaction: item.myReaction === 'like' ? null : 'like' })}><VectorMotion kind="heart" active={item.myReaction === 'like'} animateOnMount={false} /><span>{item.reactionCounts.like || ''}</span></button>
    {post && <button aria-label={t('community.comments', { count: post.commentCount })} title={t('community.comments', { count: post.commentCount })} onClick={() => openCommunity(communityPostPath(post.id))}><CommunityIcon name="comment" /><span>{post.commentCount || ''}</span></button>}
    {(['helpful', 'celebrate'] as const).map(reaction => <button className="community-extra-reaction" key={reaction} aria-label={t('community.' + reaction)} title={t('community.' + reaction)} aria-pressed={item.myReaction === reaction} disabled={!writable || !item.canInteract} aria-disabled={busy || undefined} onClick={() => void act({ ...base, operation: 'reaction', reaction: item.myReaction === reaction ? null : reaction })}><VectorMotion kind={reaction} active={item.myReaction === reaction} animateOnMount={false} /><span>{item.reactionCounts[reaction] || ''}</span></button>)}
    {onReply && <button className="community-reply-action" disabled={!writable || !item.canInteract} onClick={onReply}>{t('community.reply')}</button>}
    {post && <button className="community-bookmark" aria-label={t(post.bookmarked ? 'community.saved' : 'community.save')} title={t(post.bookmarked ? 'community.saved' : 'community.save')} aria-pressed={post.bookmarked} aria-disabled={busy || undefined} onClick={async event => {
        const trigger = event.currentTarget;
        if (!await act({ ...base, operation: 'bookmark', value: !post.bookmarked }) || post.bookmarked) return;
        const saved = trigger.closest('main')?.querySelector('.community-tabs [data-feed="saved"]');
        if (saved) accent(saved, 'bookmark', trigger);
      }}><VectorMotion kind="bookmark" active={post.bookmarked} animateOnMount={false} /></button>}
  </div><CommunityError code={error} retry={!busy && failedIntent && error === 'COMMUNITY_FAILED' ? () => void act(failedIntent) : undefined} /></>;
}

export const CommunityPostRow = memo(function CommunityPostRow({ post, onOpenPlayer, detail = false, onDeleted }: { post: CommunityPost; onOpenPlayer: (id: string) => void; detail?: boolean; onDeleted?: () => void }) {
  const { t } = useTranslation();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const topic = config.data?.topics.find(topic => topic.id === post.topicId || topic.key === post.topicId);
  return <article data-post={post.id} className={'community-post' + (detail ? ' community-post--detail' : '') + (post.images?.length ? ' community-post--photo' : '')}>
    <div className="community-post-header"><CommunityContentMenu item={post} type="post" onEdit={() => openCommunity('posts/' + encodeURIComponent(post.id) + '/edit')} onDeleted={onDeleted} /><CommunityAuthorLine author={post.author} date={post.createdAt} onOpenPlayer={onOpenPlayer} />
    <div className="community-post__topic"><button onClick={() => topic ? openTopicCommunity(topic.key) : openCommunity('topic/' + encodeURIComponent(post.topicId))}>{post.topicName}</button>{post.pinned && <span>{t('community.pinned')}</span>}{post.locked && <span>{t('community.locked')}</span>}</div></div>
    <CommunityGallery key={(post.images || []).map(image => image.id).join(':')} images={post.images || []} />
    <CommunityActions item={post} type="post" />
    {post.title && (detail ? <h1 dir="auto">{post.title}</h1> : <h2><button dir="auto" onClick={() => openCommunity(communityPostPath(post.id))}>{post.title}</button></h2>)}
    {post.body && <p dir="auto" className={detail ? 'community-body' : 'community-excerpt'}>{post.body}</p>}
    {!detail && (post.body.length > 120 || post.body.includes('\n')) && <button className="community-caption-more" onClick={() => openCommunity(communityPostPath(post.id))}>{t('community.readMore')}</button>}
    <CommunityStatus item={post} />
    {!detail && <button className="community-comments-link" onClick={() => openCommunity(communityPostPath(post.id))}>{post.commentCount ? t('community.viewComments', { count: post.commentCount }) : t('community.addComment')}</button>}
  </article>;
});
