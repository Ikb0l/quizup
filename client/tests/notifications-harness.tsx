// Deterministic local fixture. No account or server writes.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/social.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/activity.css';
import '../src/styles/history.css';
import '../src/styles/match.css';
import '../src/styles/product-clarity.css';
import '../src/styles/client-mobile.css';
import { NotificationsScreen } from '../src/components/NotificationsScreen';
import { FriendsScreen } from '../src/components/FriendsScreen';
import { MatchHistoryPanel } from '../src/components/social/MatchHistoryPanel';
import { ToastContainer } from '../src/overlays/GameOverlays';
import type { NotificationDestination } from '../src/components/activity/notificationDestination';
import { useNotificationStore, type Notification } from '../src/stores/notificationStore';
import { useFriendsStore } from '../src/stores/friendsStore';
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import nakama from '../src/shared/lib/nakama';
const params = new URLSearchParams(location.search);
await prepareFixtureLanguage(params.get('lang') || 'en');
const id = '11111111-1111-4111-8111-111111111111';
const noop = async () => {};
const targets = [
  { type: 'tournament_new', data: { tournamentId: id } },
  { type: 'friend_request', data: { fromUserId: id } },
  { type: 'category_new', data: { categoryKey: 'science' } },
  { type: 'saved_challenge_invitation', data: { challengeId: id, friendName: 'Friend', topicName: 'Science' } },
  { type: 'match_result', data: { matchId: id + '.nakama' } },
  { type: 'direct_message', data: { peerId: id } },
  { type: 'season_championship_invitation', data: { seasonId: id, titleKey: 'championship.invitationNotificationTitle', bodyKey: 'championship.invitationNotificationBody' } },
  { type: 'season_championship_invitation', data: { seasonId: id, titleKey: 'championship.promotionNotificationTitle', bodyKey: 'championship.promotionNotificationBody' } },
  { type: 'season_start', data: { seasonId: id } },
  { type: 'season_result', data: { seasonId: id } },
  { type: 'season_reward', data: { seasonId: id } },
];
let rows: Notification[] = Array.from({ length: 45 }, (_, index) => ({
  id: 'row-' + index, ...(targets[index] || { type: 'system', data: null }),
  title: 'Update ' + (index + 1), body: 'Open this update to see the relevant details.',
  actionUrl: null, isRead: false, createdAt: new Date(Date.now() - index * 60000).toISOString(),
}));
const fixture = { calls: [] as { rpc: string; payload: Record<string, unknown> }[], failRead: false, failPage: false, failActivity: false, failSearch: false,
  burst() {
    rows = [{ ...rows[0], id: 'newest', title: 'Newest update' }, ...rows];
    for (let i = 0; i < 50; i++) useNotificationStore.getState().handleIncomingNotification({ id: 'burst-' + i, type: 'system', content: { inbox: true } });
  },
  toasts() {
    for (let i = 0; i < 10; i++) useNotificationStore.getState().addToast({ type: 'category_new', title: 'Topic ' + i, data: { categoryKey: 'science' + i }, duration: 10000 });
  },
};
Object.assign(window, { notificationFixture: fixture });
const friends = Array.from({ length: 23 }, (_, i) => ({ id: id.slice(0, -2) + String(i).padStart(2, '0'), username: 'friend_' + i, displayName: 'Friend ' + i, mmr: 1000, online: false, rankTier: 'bronze' }));
useFriendsStore.setState({ friends, fetchFriends: noop, fetchRequests: noop, fetchBlockedUsers: noop,
  outgoingRequests: [{ id: 'outgoing', userId: id, username: 'SentPlayer', displayName: 'Sent player', type: 'outgoing', sentAt: Date.now() }],
  incomingRequests: friends.slice(0, 22).map(p => ({ ...p, id: 'request-' + p.id, userId: p.id, type: 'incoming', sentAt: Date.now() })),
  blockedUsers: friends.slice(0, 13).map((p,i) => ({ ...p, id: id.slice(0,-2) + String(50+i), blockedAt: Date.now() })),
});
useAuthStore.setState({ myReferralCode: { code: 'FIXTURE' }, isAuthenticated: true,
  user: { userId: id, username: 'viewer', displayName: 'Viewer', telegramId: 1, photoUrl: '',
    profile: { mmr: 1000, gamesPlayed: 0, wins: 0, losses: 0, draws: 0, rankTier: 'bronze', peakMmr: 1000 } } });
useCategoryStore.setState({ categories: [{ id: 'science', name: 'Science' }] as never });
nakama.rpc = (async (rpc: string, payload: Record<string, unknown>) => {
  fixture.calls.push({ rpc, payload });
  if (rpc === 'search_users') {
    if (fixture.failSearch) throw new Error('Offline');
    return { users: [friends[payload.cursor ? 2 : 1]], nextCursor: payload.cursor ? null : 'more' };
  }
  if (rpc === 'get_notifications') {
    if (fixture.failPage) throw new Error('Offline');
    const eligible = payload.unreadOnly ? rows.filter(row => !row.isRead) : rows;
    const offset = payload.cursor ? eligible.findIndex(row => row.id === payload.cursor) + 1 : 0;
    const page = eligible.slice(offset, offset + Number(payload.limit));
    return { notifications: structuredClone(page), unreadCount: rows.filter(row => !row.isRead).length,
      nextCursor: offset + page.length < eligible.length ? page.at(-1)!.id : null };
  }
  if (rpc === 'mark_notification_read') {
    if (fixture.failRead) throw new Error('Offline');
    rows.forEach(row => { if (payload.all || row.id === payload.notificationId) row.isRead = true; });
    return { success: true, unreadCount: rows.filter(row => !row.isRead).length };
  }
  if (rpc === 'get_friend_activity') {
    if (fixture.failActivity) throw new Error('Offline');
    return { activities: [
      { userId: id.slice(0,-2) + '50', username: 'Blocked fixture', type: 'match_win', timestamp: Date.now() },
      ...Array.from({ length: 20 }, (_, i) => ({ userId: friends[i].id, username: params.has('long') ? 'A friend with a very long display name that needs to wrap cleanly' : 'Friend', type: i % 2 ? 'perfect_game' : 'match_win', description: 'Recent activity ' + i, timestamp: Date.now() - i * 60000, data: { category: 'science' } }))] };
  }
  if (rpc === 'get_match_archive') return { matches: [], total: 0, categories: [], nextCursor: null };
  if (rpc === 'get_match_review') return { matchId: payload.matchId, summary: { matchId: payload.matchId, mode: 'ranked', category: 'science', result: 'win', playerScore: 900, opponentScore: 500, opponentName: 'Friend', opponentId: id, correctAnswers: 9, totalQuestions: 10, timestamp: Date.now(), mmrChange: 12, reviewAvailable: false }, reviewAvailable: false, questions: [], total: 0, revealedTotal: 0, nextOffset: null };
  throw new Error('Unmocked RPC: ' + rpc);
}) as typeof nakama.rpc;
export function Fixture() {
  const [destination, setDestination] = useState<NotificationDestination | null>(null);
  return <>
    {destination ? <div className="discovery arena reference-paper">
      <button onClick={() => setDestination(null)}>Return to inbox</button><output data-testid="destination">{JSON.stringify(destination)}</output>
      {destination.kind === 'match' && <MatchHistoryPanel userId={id} matchId={destination.id} onOpenPlayer={player => setDestination({ kind: 'player', id: player })} />}
    </div> : params.has('friends') ? <FriendsScreen onBack={() => {}} onOpenPlayer={player => setDestination({ kind: 'player', id: player })} />
      : <NotificationsScreen onBack={() => {}} onNavigate={setDestination} onOpenSettings={() => {}} />}
    <ToastContainer onNavigate={setDestination} />
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
