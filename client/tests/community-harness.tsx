// Deterministic browser fixture. Never contacts or mutates real accounts.
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/social.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/reports.css';
import '../src/styles/topic-presentation.css';
import { TopicDetailScreen } from '../src/screens/TopicDetailScreen';
import { TabBar } from '../src/components/ui/TabBar';
import { NotificationsButton } from '../src/components/activity/NotificationsButton';
import { NotificationsScreen } from '../src/components/NotificationsScreen';
import { openCommunity, communityPostPath } from '../src/lib/community-navigation';
import { useNotificationStore } from '../src/stores/notificationStore';
import '../src/styles/activity.css';
import { CommunityScreen } from '../src/components/community/CommunityScreen';
import { ReportDialog } from '../src/components/reports/ReportDialog';
import { useAppNavigation } from '../src/hooks/useAppNavigation';
import { AnnouncementScreen } from '../src/screens/AnnouncementScreen';
import type { PlayerAnnouncement } from '../../lib/announcements';
import { useCommunitySync } from '../src/hooks/useCommunity';
import { useCommunityStore } from '../src/stores/communityStore';
import { useAuthStore } from '../src/stores/authStore';
import { useReportStore } from '../src/stores/reportStore';
import { useTopicFollowStore } from '../src/stores/topicFollowStore';
import { usePlayerFollowStore } from '../src/stores/playerFollowStore';
import nakama from '../src/shared/lib/nakama';
import type { CommunityWriteResult, CommunityPost, CommunityComment, CommunityConfig, CommunityPreferences, CommunityReadRequest, CommunityWriteRequest } from '../src/shared/types/community';
const params = new URLSearchParams(location.search);
await prepareFixtureLanguage(params.get('lang') || 'en');
const owner = '11111111-1111-4111-8111-111111111111', peer = '22222222-2222-4222-8222-222222222222', topicId = '33333333-3333-4333-8333-333333333333';
const author = { userId: peer, displayName: 'Dilnoza', avatarUrl: '/art/avatars/owl.svg' };
const config: CommunityConfig = { enabled: !params.has('disabled'), writeEnabled: true, revision: 1, actor: { trusted: true, canWrite: true, restriction: null }, limits: { titleLength: 160, postLength: 5000, commentLength: 1500, trustAgeHours: 24, trustMatches: 3, postsPerTenMinutes: 5, postsPerDay: 20, untrustedPostsPerDay: 3, commentsPerMinute: 10, commentsPerDay: 100, untrustedCommentsPerDay: 10, reactionsPerMinute: 30, reportsPerDay: 10 }, topics: Array.from({ length: 12 }, (_, i) => ({ id: i ? 'topic-' + i : topicId, key: i ? 'topic-' + i : 'science', name: i ? 'Learning topic ' + i : 'Science', active: true, communityEnabled: true, approvalRequired: false, canPost: true, revision: 1 })) };
let posts: CommunityPost[] = Array.from({ length: 24 }, (_, i) => ({ id: 'post-' + i, topicId, topicName: 'Science', authorId: i ? peer : owner, author: i ? author : { ...author, userId: owner, displayName: 'Ikboljon' }, title: i ? `What surprised you about science? ${i}` : 'Why does the Moon look larger near the horizon?', body: 'I have been reading about how our brains judge distance. What explanation helped you understand this illusion?\n\nShare a source or a simple experiment we can try.', language: 'en', status: 'published', revision: 1, createdAt: '2026-09-19T08:00:00Z', publishedAt: '2026-09-19T08:00:00Z', editedAt: null, pinned: false, locked: false, reactionCounts: { like: 3, helpful: 2, celebrate: 0 }, myReaction: null, commentCount: i ? 0 : 2, bookmarked: false, canEdit: !i, canDelete: !i, canInteract: true }));
const comments: CommunityComment[] = [{ id: 'comment-1', postId: 'post-0', rootId: null, replyToId: null, authorId: peer, author, body: 'Try looking at the Moon through a small tube. Its apparent size is a perception effect.', status: 'published', revision: 1, createdAt: '2026-09-19T08:01:00Z', editedAt: null, tombstone: false, reactionCounts: { like: 1, helpful: 0, celebrate: 0 }, myReaction: null, replyCount: 1, canEdit: false, canDelete: false, canInteract: true }, { id: 'comment-2', postId: 'post-0', rootId: 'comment-1', replyToId: 'comment-1', authorId: owner, author: { ...author, userId: owner, displayName: 'Ikboljon' }, body: 'That is a lovely practical demonstration.', status: 'published', revision: 1, createdAt: '2026-09-19T08:02:00Z', editedAt: null, tombstone: false, reactionCounts: { like: 0, helpful: 0, celebrate: 0 }, myReaction: null, replyCount: 0, canEdit: true, canDelete: true, canInteract: true }];
const preferences: CommunityPreferences = { revision: 1, discoverable: false, publicTopicIds: [], followedTopicIds: [], onboardingComplete: false, notifications: { comments: true, replies: true, moderation: true }, mutedAuthors: [], mutedTopics: [], hiddenPosts: [] };
const photoCanvas = document.createElement('canvas'); photoCanvas.width = 900; photoCanvas.height = 900;
const photoContext = photoCanvas.getContext('2d')!;
const sky = photoContext.createLinearGradient(0, 0, 0, 900); sky.addColorStop(0, '#152c3e'); sky.addColorStop(1, '#bc8667');
photoContext.fillStyle = sky; photoContext.fillRect(0, 0, 900, 900);
photoContext.fillStyle = '#f6e8c4'; photoContext.beginPath(); photoContext.arc(575, 280, 130, 0, Math.PI * 2); photoContext.fill();
photoContext.fillStyle = '#d4c5a2'; for (const [x,y,r] of [[540,250,26],[610,305,39],[556,340,17]]) { photoContext.beginPath(); photoContext.arc(x,y,r,0,Math.PI*2); photoContext.fill(); }
photoContext.fillStyle = '#1c3338'; photoContext.beginPath(); photoContext.moveTo(0,720); photoContext.lineTo(270,580); photoContext.lineTo(520,760); photoContext.lineTo(730,640); photoContext.lineTo(900,760); photoContext.lineTo(900,900); photoContext.lineTo(0,900); photoContext.fill();
const demoPhoto = photoCanvas.toDataURL('image/jpeg', .8);
const images = new Map<string, { dataUrl: string; width: number; height: number }>();
const uploadReceipts = new Map<string, string>();
if (params.has('photos')) { posts[0].images = [{ id: 'photo-moon', width: 900, height: 900, alt: 'The Moon rising above a mountain ridge' }, { id: 'photo-moon-2', width: 900, height: 900, alt: 'Another view of the Moon' }]; images.set('photo-moon', { dataUrl: demoPhoto, width: 900, height: 900 }); images.set('photo-moon-2', { dataUrl: demoPhoto, width: 900, height: 900 }); }
if (params.has('photos-many')) { posts[1].images = [{ id: 'photo-other', width: 900, height: 900, alt: 'Another post photo' }]; images.set('photo-other', { dataUrl: demoPhoto, width: 900, height: 900 }); }
const notificationPostId = '44444444-4444-4444-8444-444444444444';
const announcement: PlayerAnnouncement = { id: '55555555-5555-4555-8555-555555555555', revision: 1,
  publishedAt: '2026-10-24T00:00:00Z', viewedAt: null, dismissedAt: null, popupAt: null, expired: false,
  document: { purpose: 'tip', title: { en: 'Explore a new topic', uz: 'Yangi mavzuni o‘rganing' },
    body: { en: 'Try **Science** today.\n\n- Read each question carefully.\n- Keep learning.', uz: 'Bugun **Science** mavzusini sinab ko‘ring.' },
    images: [], actions: [{ kind: 'topic', target: 'science', label: { en: 'Explore Science', uz: 'Science mavzusini ochish' } }],
    startsAt: null, endsAt: null, popup: false } };
if (params.has('navigation')) { posts[0].id = notificationPostId; comments.forEach(comment => { comment.postId = notificationPostId; }); }
const notifications = [
  { id: 'notification-1', type: 'community_comment', title: 'A new comment', body: 'Join the discussion', data: { postId: notificationPostId }, actionUrl: null, isRead: false, createdAt: new Date().toISOString() },
  { id: 'notification-2', type: 'system', title: 'Welcome', body: 'Your inbox is ready', data: null, actionUrl: null, isRead: false, createdAt: new Date().toISOString() },
];
useNotificationStore.setState({ unreadCount: notifications.length });
const receipts = new Map<string, CommunityWriteResult>();
const fixture = { writeDelayMs: 80, imageDelayMs: 0, feedDelayMs: 0, failFeedOnce: false, failUpload: false, loseUploadResponse: false, failImageRead: false, setPhotoDimensions: (width: number, height: number) => { if (posts[0].images?.[0]) Object.assign(posts[0].images[0], { width, height }); useCommunityStore.getState().invalidate(); }, removePhotos: () => { posts[0].images = []; useCommunityStore.getState().invalidate(); }, demoPhoto, loseNextResponse: false, applications: {} as Record<string, number>, setOwnStatus: (status: CommunityPost['status']) => { posts[0].status = status; posts[0].canEdit = false; comments[1].status = status; comments[1].canEdit = false; useCommunityStore.getState().invalidate(); }, calls: [] as { name: string; payload: Record<string, unknown> }[], failNext: false, staleNext: false, config, preferences,
  switchAccount: () => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, userId: peer } }),
  prepend: () => { posts.unshift({ ...posts[1], id: "fresh", title: "Fresh discussion" }); useCommunityStore.getState().invalidate(); },
  block: () => { posts = []; useCommunityStore.getState().invalidate(true); },
  refresh: (clear = false) => useCommunityStore.getState().invalidate(clear),
};
Object.assign(window, { communityFixture: fixture });
const rpc = async (name: string, raw: Record<string, unknown>) => {
  fixture.calls.push({ name, payload: structuredClone(raw) });
  if (name === 'announcements_read') {
    if (raw.view === 'detail' && raw.id !== announcement.id) throw new Error('ANNOUNCEMENT_UNAVAILABLE');
    return structuredClone({ items: [announcement], hasMore: false });
  }
  if (name === 'announcements_interact') {
    if (raw.operation === 'view' || raw.operation === 'click') announcement.viewedAt = new Date().toISOString();
    return { ok: true, action: raw.operation === 'click' ? announcement.document.actions[0] : undefined };
  }
  const r = raw as unknown as CommunityReadRequest, w = raw as unknown as CommunityWriteRequest;
  if (name === 'community_media') {
    if (raw.operation === 'read') { if (fixture.imageDelayMs) await new Promise(resolve => setTimeout(resolve, fixture.imageDelayMs)); if (fixture.failImageRead) throw new Error('COMMUNITY_IMAGE_UNAVAILABLE'); return { dataUrl: images.get(String(raw.imageId))?.dataUrl || demoPhoto }; }
    if (fixture.failUpload) { fixture.failUpload = false; throw new Error('offline'); }
    let id = uploadReceipts.get(String(raw.requestId));
    if (!id) { id = crypto.randomUUID(); uploadReceipts.set(String(raw.requestId), id); images.set(id, { dataUrl: String(raw.dataUrl), width: 900, height: 900 }); }
    if (fixture.loseUploadResponse) { fixture.loseUploadResponse = false; throw new Error('lost response'); }
    return { image: { id, width: 900, height: 900, alt: '' } };
  }
  if (name === 'community_read') {
    if (r.view === 'config') return structuredClone(config);
    if (r.view === 'preferences') return structuredClone(preferences);
    if (r.view === 'discover') return { topics: [{ id: topicId, name: 'Science', reason: 'played', postCount: 24 }], players: [{ author, sharedTopics: [{ id: topicId, name: 'Science' }] }] };
    if (r.view === 'feed') { if (fixture.feedDelayMs) await new Promise(resolve => setTimeout(resolve, fixture.feedDelayMs)); if (fixture.failFeedOnce) { fixture.failFeedOnce = false; throw new Error('offline'); } let items = posts.filter(p => (['saved', 'mine', 'profile'].includes(r.scope || '') || !preferences.hiddenPosts.some(h => h.id === p.id)) && !preferences.mutedAuthors.some(a => a.id === p.authorId) && !preferences.mutedTopics.some(t => t.id === p.topicId)); if (r.scope === 'saved') items = items.filter(p => p.bookmarked); if (r.scope === 'mine') items = items.filter(p => p.authorId === owner); if (r.search) items = items.filter(p => p.title.includes(r.search!) || p.body.includes(r.search!)); const offset = Number(r.cursor || 0); return structuredClone({ items: items.slice(offset, offset + 20), nextCursor: offset + 20 < items.length ? String(offset + 20) : null, pinned: [], snapshot: 'fixture' }); }
    if (r.view === 'post') { const post = posts.find(p => p.id === r.postId); if (!post) throw new Error('COMMUNITY_UNAVAILABLE'); const comment = comments.find(c => c.id === r.anchorId); return structuredClone({ post, ...(comment ? { anchor: { rootId: comment.rootId, commentId: comment.id } } : {}) }); }
    if (r.view === 'comments') return structuredClone({ items: comments.filter(c => c.postId === r.postId && c.rootId === (r.rootId || null)), nextCursor: null });
  }
  if (name === 'community_write') {
    await new Promise(resolve => setTimeout(resolve, fixture.writeDelayMs));
    if (receipts.has(w.requestId)) return structuredClone(receipts.get(w.requestId));
    if (fixture.failNext) { fixture.failNext = false; throw new Error('offline'); }
    if (fixture.staleNext) { fixture.staleNext = false; const post = posts.find(p => p.id === w.targetId)!; post.revision++; post.body = 'A newer version from another device.'; throw new Error('COMMUNITY_STALE'); }
    const item = (w.targetType === 'comment' || w.operation.startsWith('comment_') ? comments : posts).find(p => p.id === w.targetId);
    if (w.operation === 'reaction' && item) { if (item.myReaction) item.reactionCounts[item.myReaction]--; item.myReaction = w.reaction || null; if (w.reaction) item.reactionCounts[w.reaction]++; }
    if (w.operation === 'bookmark') (item as CommunityPost).bookmarked = !!w.value;
    if (w.operation === 'post_create') { const post = { ...posts[0], id: 'new-post', title: w.title!, body: w.body!, language: w.language!, images: (w.images || []).map(image => ({ ...image, width: 900, height: 900 })), revision: 1, commentCount: 0 }; posts.unshift(post); return { success: true, id: post.id, status: 'published' }; }
    if (w.operation === 'post_edit' && item) { Object.assign(item, { title: w.title, body: w.body, images: (w.images || []).map(image => ({ ...image, width: 900, height: 900 })), revision: item.revision + 1 }); }
    if (w.operation === 'post_delete') { if (!item) throw new Error('COMMUNITY_UNAVAILABLE'); posts = posts.filter(p => p.id !== w.targetId); }
    if (w.operation === 'comment_create') { const parent = comments.find(c => c.id === w.replyToId); const rootId = parent ? parent.rootId || parent.id : null; const comment = { ...comments[1], id: 'new-comment-' + comments.length, postId: w.postId!, body: w.body!, rootId, replyToId: w.replyToId || null, replyCount: 0 }; comments.push(comment); if (rootId) comments.find(c => c.id === rootId)!.replyCount++; return { success: true, id: comment.id, status: 'published' }; }
    if (w.operation === 'comment_edit' && item) { item.body = w.body!; item.revision++; }
    if (w.operation === 'comment_delete' && item) { (item as CommunityComment).tombstone = true; item.body = ''; }
    if (w.operation === 'preferences') { if (w.expectedRevision !== preferences.revision) throw new Error('COMMUNITY_STALE'); Object.assign(preferences, { revision: preferences.revision + 1, discoverable: w.discoverable ?? preferences.discoverable, publicTopicIds: w.publicTopicIds ?? preferences.publicTopicIds, notifications: w.notifications, ...(w.onboardingComplete ? { onboardingComplete: true, followedTopicIds: [...new Set([...preferences.followedTopicIds, ...w.followTopicIds!])] } : {}) }); }
    if (w.operation === 'hide') preferences.hiddenPosts = w.value ? [...preferences.hiddenPosts, { id: w.targetId!, title: posts.find(p => p.id === w.targetId)!.title }] : preferences.hiddenPosts.filter(p => p.id !== w.targetId);
    if (w.operation === 'mute_author') preferences.mutedAuthors = w.value ? [{ id: w.targetId!, name: 'Dilnoza' }] : [];
    if (w.operation === 'mute_topic') preferences.mutedTopics = w.value ? [{ id: w.topicId!, name: 'Science' }] : [];
    if (w.operation === 'report') return { success: true, reportId: 'report-1', duplicate: false, report: { id: 'report-1', kind: 'community_post', reasonCode: w.reasonCode, reasonLabels: { en: 'Spam', uz: 'Spam' }, note: w.note, status: 'pending', outcome: '', subject: 'Reported post', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } };
    const result: CommunityWriteResult = { success: true, id: w.targetId, status: 'published', ...(w.operation === 'preferences' ? { revision: preferences.revision } : {}) };
    if ((w.operation === 'reaction' || w.operation === 'bookmark') && item) result.interaction = { myReaction: item.myReaction, reactionCounts: { ...item.reactionCounts }, ...(w.operation === 'bookmark' ? { bookmarked: (item as CommunityPost).bookmarked } : {}) };
    receipts.set(w.requestId, structuredClone(result)); fixture.applications[w.operation] = (fixture.applications[w.operation] || 0) + 1;
    if (fixture.loseNextResponse) { fixture.loseNextResponse = false; throw new Error('Response lost after commit'); }
    return result;
  }
  if (name === 'get_notifications') return structuredClone({ notifications: raw.unreadOnly ? notifications.filter(n => !n.isRead) : notifications, unreadCount: notifications.filter(n => !n.isRead).length, nextCursor: null });
  if (name === 'mark_notification_read') { notifications.forEach(n => { if (raw.all || raw.notificationId === n.id) n.isRead = true; }); return { success: true, unreadCount: notifications.filter(n => !n.isRead).length }; }
  if (name === 'get_categories') return { categories: [{ id: 'science', databaseId: topicId, name: 'Science', description: 'Explore the world around you.', icon: '🌍' }] };
  if (name === 'get_category_mmr') return { gamesPlayed: 5, wins: 3, losses: 2, mmr: 1200 };
  if (name === 'get_report_reasons') return { reasons: [{ code: 'spam', labelEn: 'Spam', labelUz: 'Spam' }] };
  if (name === 'get_topic_follows') return { topicIds: [] };
  if (name === 'get_player_follows') return { userId: raw.userId, following: false, followsYou: false, followerCount: 0, followingCount: 0 };
  if (name === 'set_player_follow') return { userId: raw.targetUserId, following: raw.following };
  return {};
};
nakama.rpc = rpc as typeof nakama.rpc;
useAuthStore.setState({ user: { userId: owner, displayName: 'Ikboljon' } as NonNullable<ReturnType<typeof useAuthStore.getState>['user']>, isAuthenticated: true });
useCommunityStore.getState().setOwner(owner); useReportStore.getState().setOwner(owner); usePlayerFollowStore.getState().setOwner(owner); useTopicFollowStore.setState({ userId: owner, loaded: true });
export function Harness() {
  useCommunitySync(); const navigation = useAppNavigation();
  if (params.has('navigation')) return <>
    {navigation.feature === 'notifications' ? <NotificationsScreen onBack={navigation.back} onOpenSettings={() => navigation.openFeature('settings')} onOpenAnnouncements={() => navigation.openAnnouncement()} onNavigate={destination => { if (destination.kind === 'community') openCommunity(communityPostPath(destination.id, destination.commentId)); }} />
      : navigation.feature === 'announcements' ? <AnnouncementScreen initialId={navigation.selectedAnnouncementId || undefined} onBack={navigation.back} onOpen={navigation.openAnnouncement} onAction={action => { if (action.kind === 'topic') navigation.openTopic(action.target); }} />
      : navigation.feature === 'community' ? <CommunityScreen onBack={navigation.back} onOpenPlayer={navigation.openPlayer} onOpenTopic={navigation.openTopic} onOpenNotifications={() => navigation.openFeature('notifications')} onOpenAnnouncements={() => navigation.openAnnouncement()} />
      : <main data-testid="navigation-destination"><h1>{navigation.feature || navigation.activeTab}</h1><button onClick={navigation.back}>Back</button><NotificationsButton onClick={() => navigation.openFeature('notifications')} /></main>}
    {!navigation.feature || navigation.feature === 'community' ? <TabBar activeTab={navigation.activeTab} onTabChange={navigation.setActiveTab} /> : null}
  </>;
  return <>{navigation.selectedTopicId ? <TopicDetailScreen topicId={navigation.selectedTopicId} onBack={navigation.back} onPlay={() => {}} onRankings={() => navigation.setActiveTab('leaderboard')} onFriends={() => navigation.setActiveTab('friends')} onOpenPlayer={navigation.openPlayer} onOpenTopic={navigation.openTopic} /> : <CommunityScreen onBack={navigation.back} onOpenPlayer={navigation.openPlayer} onOpenTopic={navigation.openTopic} onOpenNotifications={() => navigation.openFeature('notifications')} />}<ReportDialog onOpenReports={() => navigation.openFeature('reports')} /></>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
