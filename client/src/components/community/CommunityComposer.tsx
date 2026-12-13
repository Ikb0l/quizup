import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useAuthStore } from '../../stores/authStore';
import { useCommunityStore, communityError } from '../../stores/communityStore';
import { readCommunityDraft, saveCommunityDraft, clearCommunityDraftIfUnchanged, prepareCommunityDraft, type CommunityDraft } from '../../lib/community-drafts';
import { communityPostPath, openCommunity } from '../../lib/community-navigation';
import { CommunityPhotoPicker } from './CommunityPhotoPicker';
import { CommunityGallery } from './CommunityMedia';
import { CommunityError } from './CommunityUI';
import type { CommunityConfig, CommunityPost } from '../../shared/types/community';

export function CommunityComposer({ postId, topicId, onBack }: { postId?: string; topicId?: string; onBack: () => void }) {
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const releaseThread = useCommunityStore(state => state.releaseThread);
  useEffect(() => () => { if (postId) releaseThread(postId); }, [postId, releaseThread]);
  const post = useCommunityRead<{ post: CommunityPost }>({ view: 'post', postId }, !!postId);
  const { t } = useTranslation();
  const owner = useAuthStore(s => s.user?.userId);
  if (post.error) return <CommunityError code={post.error} retry={() => void post.refresh()} />;
  if (!config.data || !owner || (postId && !post.data)) return <p role="status">{t('common.loading')}</p>;
  return <ComposerForm key={owner + ':' + (postId || topicId || 'new')} owner={owner} config={config.data} post={post.data?.post} topicId={topicId} onBack={onBack} refresh={() => void post.refresh()} />;
}
function ComposerForm({ owner, config, post, topicId, onBack, refresh }: { owner: string; config: CommunityConfig; post?: CommunityPost; topicId?: string; onBack: () => void; refresh: () => void }) {
  const { t, i18n } = useTranslation();
  const destination = post ? 'edit:' + post.id : 'new:' + (topicId || 'any');
  const [draft, setDraft] = useState<CommunityDraft>(() => readCommunityDraft(owner, destination) || { title: post?.pendingRevision?.title ?? post?.title ?? '', body: post?.pendingRevision?.body ?? post?.body ?? '', topicId: post?.topicId || config.topics.find(t => t.id === topicId || t.key === topicId)?.id || '', language: (post?.pendingRevision?.language || post?.language || (i18n.language.startsWith('uz') ? 'uz' : 'en')) as CommunityDraft['language'], images: post?.pendingRevision?.images ?? post?.images ?? [], revision: post?.revision, requestId: crypto.randomUUID() });
  const [pendingPhotos, setPendingPhotos] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [storageError, setStorageError] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) actions.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { setStorageError(!saveCommunityDraft(owner, destination, draft)); }, [owner, destination, draft]);
  const topic = config.topics.find(t => t.id === draft.topicId);
  const stale = !!post && draft.revision !== post.revision;
  const allowed = config.enabled && config.writeEnabled && config.actor.canWrite && (post ? post.canEdit : topic?.canPost);
  async function submit() {
    if (busy || !allowed || stale || pendingPhotos || (!draft.body.trim() && !draft.images?.length)) return;
    const prepared = prepareCommunityDraft(draft); setDraft(prepared); saveCommunityDraft(owner, destination, prepared); setBusy(true); setError(null);
    try {
      const result = await useCommunityStore.getState().write({ operation: post ? 'post_edit' : 'post_create', requestId: prepared.requestId, targetId: post?.id, expectedRevision: prepared.revision, topicId: prepared.topicId, title: prepared.title.trim(), body: prepared.body.trim(), language: prepared.language, images: (prepared.images || []).map(({ id, alt }) => ({ id, alt })) });
      if (!result.id && !post?.id) throw new Error('COMMUNITY_FAILED');
      clearCommunityDraftIfUnchanged(owner, destination, prepared);
      if (!active.current || useAuthStore.getState().user?.userId !== owner) return;
      if (post && window.history.state?.communityEditOrigin === post.id) window.history.back();
      else openCommunity(communityPostPath(result.id || post!.id), true);
    } catch (e) { if (active.current) { const code = communityError(e); setError(code); if (code === 'COMMUNITY_STALE') refresh(); } } finally { if (active.current) setBusy(false); }
  }
  return <form className="community-composer" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <h1>{t(post ? 'community.editPost' : 'community.writePost')}</h1><p>{t('community.composerHint')}</p>
    <CommunityPhotoPicker images={draft.images || []} disabled={busy || !config.writeEnabled || !config.actor.canWrite} onPending={setPendingPhotos} onChange={images => setDraft(current => ({ ...current, images }))} />
    <fieldset disabled={busy}><div className="community-composer-options"><label>{t('community.topic')}<select aria-label={t('community.topic')} required disabled={!!post} value={draft.topicId} onChange={e => setDraft({ ...draft, topicId: e.target.value })}><option value="">{t('community.chooseTopic')}</option>{config.topics.filter(topic => (topic.active && topic.communityEnabled) || topic.id === draft.topicId).map(topic => <option key={topic.id} value={topic.id} disabled={!topic.canPost && !post}>{topic.name}</option>)}</select></label>
    <label>{t('community.language')}<select aria-label={t('community.language')} value={draft.language} onChange={e => setDraft({ ...draft, language: e.target.value as CommunityDraft['language'] })}><option value="en">English</option><option value="uz">O‘zbekcha</option><option value="und">{t('community.otherLanguage')}</option></select></label></div>
    <label>{t('community.postTitle')}<input aria-label={t('community.postTitle')} dir="auto" placeholder={t('community.optionalTitle')} maxLength={config.limits.titleLength} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /><small>{draft.title.length}/{config.limits.titleLength}</small></label>
    <label>{t('community.body')}<textarea aria-label={t('community.body')} required={!draft.images?.length} dir="auto" rows={4} placeholder={t('community.captionHint')} maxLength={config.limits.postLength} value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} /><small>{draft.body.length}/{config.limits.postLength}</small></label></fieldset>
    <p className="community-muted" role="status">{t(storageError ? 'community.draftMemoryOnly' : 'community.draftSaved')}</p>
    {topic?.approvalRequired && <p className="community-notice">{t('community.approvalHint')}</p>}
    {post?.pendingRevision && <p className="community-notice">{t('community.pendingRevision')}</p>}
    {stale && <div className="community-notice" data-feedback="notice" role="alert"><p>{t('community.staleDraft')}</p><details><summary>{t('community.latestVersion')}</summary><h3>{post?.pendingRevision?.title || post?.title}</h3><p className="community-body">{post?.pendingRevision?.body ?? post?.body}</p><CommunityGallery images={post?.pendingRevision?.images ?? post?.images ?? []} /></details><button type="button" onClick={() => { setDraft({ ...draft, revision: post!.revision, signature: undefined }); setError(null); }}>{t('community.keepDraft')}</button></div>}
    {(!config.writeEnabled || !config.actor.canWrite || (post && !post.canEdit) || (topic && !topic.canPost)) && <p className="community-notice">{t('community.readOnly')}</p>}
    <CommunityError code={error} />
    <div ref={actions} className="community-toolbar"><button className="community-primary" disabled={busy || !allowed || stale || pendingPhotos || (!draft.body.trim() && !draft.images?.length) || !draft.topicId}>{t(busy ? 'community.saving' : post ? 'community.saveChanges' : 'community.publish')}</button><button type="button" disabled={busy} onClick={onBack}>{t('community.closeDraft')}</button></div>
  </form>;
}
