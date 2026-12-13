import { CommunityContentMenu } from './CommunityContentMenu';
import { openCommunity, communityPostPath } from '../../lib/community-navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { useAccent } from '../../hooks/useAccent';
import { useTranslation } from 'react-i18next';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useAutosizeTextarea } from '../../hooks/useAutosizeTextarea';
import { useAuthStore } from '../../stores/authStore';
import { useCommunityStore, communityError } from '../../stores/communityStore';
import { readCommunityDraft, saveCommunityDraft, clearCommunityDraftIfUnchanged, prepareCommunityDraft, type CommunityDraft } from '../../lib/community-drafts';
import { CommunityActions, CommunityAuthorLine, CommunityError, CommunityPostRow, CommunityStatus } from './CommunityUI';
import type { CommunityComment, CommunityConfig, CommunityPage, CommunityPost } from '../../shared/types/community';

export function CommunityDetail({ postId, anchorId, onOpenPlayer, onBack }: { postId: string; anchorId?: string; onOpenPlayer: (id: string) => void; onBack: () => void }) {
  const { t } = useTranslation();
  const result = useCommunityRead<{ post: CommunityPost; anchor?: { rootId: string | null; commentId: string } }>({ view: 'post', postId, anchorId });
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const releaseThread = useCommunityStore(state => state.releaseThread);
  useEffect(() => () => releaseThread(postId), [postId, releaseThread]);
  if (!result.data) return <><CommunityError code={result.error} retry={result.error === 'COMMUNITY_UNAVAILABLE' ? undefined : () => void result.refresh()} />{result.loading && <p role="status">{t('common.loading')}</p>}</>;
  const post = result.data.post;
  const anchor = result.data.anchor;
  return <div className="community-detail"><CommunityError code={result.error} retry={() => void result.refresh()} /><CommunityPostRow post={post} detail onOpenPlayer={onOpenPlayer} onDeleted={onBack} />
    <section className="community-comments"><h2>{t('community.comments', { count: post.commentCount })}</h2>
      {post.locked && <p className="community-notice">{t('community.lockedHint')}</p>}
      {post.canInteract && config.data?.actor.canWrite && config.data.writeEnabled && !post.locked && <CommentComposer postId={postId} config={config.data} />}
      {anchorId && !anchor && <p className="community-notice" role="status">{t('community.removedComment')}</p>}
      {anchor && <button className="community-comments-link" onClick={() => openCommunity(communityPostPath(postId), true)}>{t('community.allComments')}</button>}
      <CommentList postId={postId} rootId={null} anchorId={anchor?.commentId} anchorRootId={anchor?.rootId} config={config.data} locked={post.locked} onOpenPlayer={onOpenPlayer} />
    </section>
  </div>;
}
function CommentList({ postId, rootId, anchorId, anchorRootId, config, locked, onOpenPlayer }: { postId: string; rootId: string | null; anchorId?: string; anchorRootId?: string | null; config?: CommunityConfig; locked: boolean; onOpenPlayer: (id: string) => void }) {
  const { t } = useTranslation();
  const accent = useAccent();
  const anchored = useRef<string | undefined>(undefined);
  const page = useCommunityRead<CommunityPage<CommunityComment> & { anchorRoot?: CommunityComment }>({ view: 'comments', postId, rootId, anchorId, limit: 20 });
  const items = page.data?.items || [];
  const anchorRoot = page.data?.anchorRoot;
  const rows = anchorRoot && !rootId && !items.some(item => item.id === anchorRoot.id) ? [anchorRoot, ...items] : items;
  useEffect(() => {
    if (!anchorId || !page.data || anchored.current === anchorId) return;
    const element = document.getElementById('community-comment-' + anchorId);
    if (element) { anchored.current = anchorId; element.scrollIntoView({ block: 'center', behavior: 'instant' }); element.focus({ preventScroll: true }); accent(element, 'gold'); }
  }, [anchorId, page.data, accent]);
  return <div className={rootId ? 'community-replies' : 'community-roots'}><CommunityError code={page.error} retry={() => void page.refresh()} />
    {page.loading && !page.data && <p role="status">{t('common.loading')}</p>}
    {rows.map(comment => <CommentRow key={comment.id + ':' + (anchorId || '')} comment={comment} config={config} locked={locked} expanded={comment.id === anchorRootId} anchorId={anchorId} onOpenPlayer={onOpenPlayer} refresh={() => void page.refresh()} />)}
    {page.data?.nextCursor && <button className="community-load" disabled={page.loading} onClick={() => void page.more()}>{t(page.loading ? 'common.loading' : rootId ? 'community.moreReplies' : 'community.moreComments')}</button>}
    {page.data && !rows.length && !rootId && <p className="community-muted">{t('community.noComments')}</p>}
  </div>;
}
function CommentRow({ comment, config, locked, expanded, anchorId, onOpenPlayer, refresh }: { comment: CommunityComment; config?: CommunityConfig; locked: boolean; expanded: boolean; anchorId?: string; onOpenPlayer: (id: string) => void; refresh: () => void }) {
  const { t } = useTranslation();
  const [replies, setReplies] = useState(expanded), [reply, setReply] = useState(false), [editing, setEditing] = useState(false);
  const root = comment.rootId || comment.id;
  return <article id={'community-comment-' + comment.id} tabIndex={-1} className={'community-comment' + (anchorId === comment.id ? ' community-comment--anchor' : '')}>
    {comment.tombstone ? <p className="community-muted">{t('community.removedComment')}</p> : <><div className="community-comment-header"><CommunityAuthorLine author={comment.author} date={comment.createdAt} onOpenPlayer={onOpenPlayer} /><CommunityContentMenu type="comment" item={comment} onEdit={() => { setEditing(true); setReply(false); }} onDeleted={() => { setEditing(false); setReply(false); refresh(); }} /></div>
      <p className="community-body" dir="auto">{comment.body}</p><CommunityStatus item={comment} />
      <CommunityActions type="comment" item={comment} onReply={!locked ? () => { setReply(!reply); setEditing(false); } : undefined} />
      {editing && config && <CommentComposer key={'edit:' + comment.id} postId={comment.postId} config={config} comment={comment} onDone={() => setEditing(false)} refresh={refresh} />}
      {reply && config && <CommentComposer key={'reply:' + comment.id} postId={comment.postId} config={config} replyToId={comment.id} replyName={comment.author?.displayName} onDone={() => { setReply(false); setReplies(true); }} />}
    </>}
    {!comment.rootId && comment.replyCount > 0 && <button className="community-comments-link" aria-expanded={replies} onClick={() => setReplies(!replies)}>{t(replies ? 'community.hideReplies' : 'community.showReplies', { count: comment.replyCount })}</button>}
    {!comment.rootId && replies && <CommentList postId={comment.postId} rootId={root} config={config} locked={locked} anchorId={anchorId} onOpenPlayer={onOpenPlayer} />}
  </article>;
}
function CommentComposer({ postId, replyToId, replyName, comment, config, onDone, refresh }: { postId: string; replyToId?: string; replyName?: string; comment?: CommunityComment; config: CommunityConfig; onDone?: () => void; refresh?: () => void }) {
  const { t, i18n } = useTranslation();
  const owner = useAuthStore(s => s.user?.userId || '');
  const destination = comment ? 'comment-edit:' + comment.id : 'comment:' + postId + ':' + (replyToId || 'root');
  const [draft, setDraft] = useState<CommunityDraft>(() => readCommunityDraft(owner, destination) || { body: comment?.pendingRevision?.body ?? comment?.body ?? '', title: '', topicId: '', language: i18n.language.startsWith('uz') ? 'uz' : 'en', revision: comment?.revision, requestId: crypto.randomUUID() });
  const input = useAutosizeTextarea(draft.body);
  const counterId = useId();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [saved, setSaved] = useState<{ status: string; version: number } | null>(null), [storageError, setStorageError] = useState(false);
  const version = useCommunityStore(state => state.version);
  useEffect(() => {
    if (saved?.status !== 'published') return;
    const timeout = window.setTimeout(() => setSaved(null), 3500);
    return () => window.clearTimeout(timeout);
  }, [saved]);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const stale = !!comment && draft.revision !== comment.revision;
  useEffect(() => { setStorageError(!saveCommunityDraft(owner, destination, draft)); }, [owner, destination, draft]);
  async function submit() {
    if (busy || stale || !draft.body.trim()) return;
    const prepared = prepareCommunityDraft(draft); setDraft(prepared); saveCommunityDraft(owner, destination, prepared); setBusy(true); setError(null);
    try {
      const result = await useCommunityStore.getState().write({ operation: comment ? 'comment_edit' : 'comment_create', targetId: comment?.id, postId, replyToId: replyToId || null, body: prepared.body.trim(), expectedRevision: prepared.revision, requestId: prepared.requestId });
      clearCommunityDraftIfUnchanged(owner, destination, prepared);
      if (!active.current || useAuthStore.getState().user?.userId !== owner) return;
      setDraft({ ...draft, body: '', requestId: crypto.randomUUID(), signature: undefined }); setSaved({ status: result.status || 'published', version: useCommunityStore.getState().version }); onDone?.();
    } catch (e) { if (active.current) { const code = communityError(e); setError(code); if (code === 'COMMUNITY_STALE') refresh?.(); } } finally { if (active.current) setBusy(false); }
  }
  return <form className="community-comment-form" onSubmit={e => { e.preventDefault(); void submit(); }}><label>{t(comment ? 'community.editComment' : replyToId ? 'community.replyTo' : 'community.joinConversation', { name: replyName || '' })}<textarea ref={input} dir="auto" required rows={1} aria-describedby={counterId} maxLength={config.limits.commentLength} disabled={busy} value={draft.body} onChange={e => { setDraft({ ...draft, body: e.target.value }); setSaved(null); }} /></label>
    {stale && <div className="community-notice"><p>{t('community.staleDraft')}</p><p dir="auto">{comment?.pendingRevision?.body || comment?.body}</p><button type="button" onClick={() => { setDraft({ ...draft, revision: comment!.revision, signature: undefined }); setError(null); }}>{t('community.keepDraft')}</button></div>}
    {storageError && <p role="status">{t('community.draftMemoryOnly')}</p>}<CommunityError code={error} />{saved?.version === version && <p role="status">{t('community.status.' + saved.status)}</p>}
    <div className="community-comment-footer"><small id={counterId}>{draft.body.length}/{config.limits.commentLength}</small><div className="community-toolbar"><button className="community-primary" disabled={busy || stale || !draft.body.trim() || !config.writeEnabled || !config.actor.canWrite}>{t(busy ? 'community.saving' : comment ? 'community.saveChanges' : 'community.sendComment')}</button>{onDone && <button type="button" disabled={busy} onClick={onDone}>{t('common.cancel')}</button>}</div></div>
  </form>;
}
