import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useCommunityStore } from '../../stores/communityStore';
import { useReportStore } from '../../stores/reportStore';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useCommunityAction } from '../../hooks/useCommunityAction';
import type { CommunityComment, CommunityConfig, CommunityPost, CommunityWriteRequest } from '../../shared/types/community';
import { EditIcon, FlagIcon, MoreIcon, MuteIcon, TrashIcon } from '../ui/Icons';
import { CommunitySheet } from './CommunitySheet';
import { CommunityError } from './CommunityUI';

export function CommunityContentMenu({ item, type, onEdit, onDeleted }: { item: CommunityPost | CommunityComment; type: 'post' | 'comment'; onEdit?: () => void; onDeleted?: () => void }) {
  const { t } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const action = useCommunityAction();
  const [panel, setPanel] = useState<'menu' | 'delete' | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (panel === 'delete') cancel.current?.focus({ preventScroll: true }); }, [panel]);
  const own = !!ownerId && item.authorId === ownerId;
  const writable = !!config.data?.writeEnabled && !!config.data.actor.canWrite;
  const post = type === 'post' ? item as CommunityPost : null;
  const base = { targetId: item.id, targetType: type };
  const close = () => { if (!action.busy) { setPanel(null); action.clearError(); } };
  async function act(intent: Omit<CommunityWriteRequest, 'requestId'>) {
    if (!await action.act(intent)) return;
    setPanel(null);
    if (intent.operation === 'post_delete' || intent.operation === 'comment_delete') onDeleted?.();
  }
  return <>
    <button type="button" className="community-content-menu" aria-label={t(type === 'post' ? 'community.postActions' : 'community.commentActions')} aria-haspopup="dialog" aria-expanded={!!panel} onClick={() => setPanel('menu')}><MoreIcon size={22} /></button>
    {panel && <CommunitySheet title={t(panel === 'delete' ? type === 'post' ? 'community.deletePost' : 'community.deleteComment' : type === 'post' ? 'community.postActions' : 'community.commentActions')} onClose={close} busy={action.busy}>
      {panel === 'menu' ? <nav aria-label={t('community.more')}>
        {item.canEdit && onEdit && <button type="button" disabled={action.busy || !writable} onClick={() => { close(); onEdit(); }}><EditIcon size={20} />{t('community.edit')}</button>}
        {item.canDelete && <button type="button" className="community-danger" disabled={action.busy} onClick={() => { action.clearError(); setPanel('delete'); }}><TrashIcon size={20} />{t('community.delete')}</button>}
        {post && <><button type="button" disabled={action.busy} onClick={() => void act({ ...base, operation: 'hide', value: true })}><MuteIcon size={20} />{t('community.hide')}</button><button type="button" disabled={action.busy} onClick={() => void act({ operation: 'mute_topic', topicId: post.topicId, value: true })}><MuteIcon size={20} />{t('community.muteTopic')}</button></>}
        {item.authorId && !own && <button type="button" disabled={action.busy} onClick={() => void act({ operation: 'mute_author', targetId: item.authorId!, value: true })}><MuteIcon size={20} />{t('community.muteAuthor')}</button>}
        {!own && <button type="button" disabled={action.busy} onClick={() => { close(); void useReportStore.getState().open({ kind: type === 'post' ? 'community_post' : 'community_comment', targetId: item.id, subject: post?.title || item.body.slice(0, 100) }); }}><FlagIcon size={20} />{t('community.report')}</button>}
      </nav> : <>
        <p className="community-delete-hint">{t('community.deleteConfirm')}</p>
        {(post?.title || item.body) && <blockquote className="community-delete-preview" dir="auto">{post?.title || item.body}</blockquote>}
        <div className="community-delete-buttons">
          <button ref={cancel} type="button" disabled={action.busy} onClick={close}>{t('common.cancel')}</button>
          <button type="button" className="community-delete-submit" disabled={action.busy || action.error === 'COMMUNITY_STALE'} onClick={() => void act(action.failedIntent || { ...base, operation: type === 'post' ? 'post_delete' : 'comment_delete', expectedRevision: item.revision })}>{t(action.busy ? 'community.deleting' : 'community.delete')}</button>
        </div>
      </>}
      <CommunityError code={action.error} retry={action.failedIntent && action.error === 'COMMUNITY_FAILED' ? () => void act(action.failedIntent!) : undefined} />
      {action.error === 'COMMUNITY_STALE' && <button type="button" className="community-load" onClick={() => { close(); useCommunityStore.getState().invalidate(); }}>{t('community.reviewUpdated')}</button>}
    </CommunitySheet>}
  </>;
}
