// Deterministic browser fixture. This never contacts or changes real accounts.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/app-styles.css';
import '../src/styles/home-lobby.css';
import { NotificationsScreen } from '../src/components/NotificationsScreen';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import SavedChallengesScreen from '../src/components/challenges/SavedChallengesScreen';
import { SavedChallengeEntry } from '../src/components/challenges/SavedChallengeEntry';
import { FriendsScreen } from '../src/components/FriendsScreen';
import { ChallengeFriendDialog } from '../src/components/ChallengeFriendDialog';
import { ChallengeModal } from '../src/components/ChallengeModal';
import { useAppNavigation } from '../src/hooks/useAppNavigation';
import { useSavedChallengeStore } from '../src/stores/savedChallengeStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useFriendsStore } from '../src/stores/friendsStore';
import { useGameStore } from '../src/stores/gameStore';
import { ReportDialog } from '../src/components/reports/ReportDialog';
import { useReportStore } from '../src/stores/reportStore';
import nakama from '../src/shared/lib/nakama';
import type { SavedChallenge, SavedChallengeQuestion, SavedChallengeReview } from '../src/shared/types/savedChallenge';
const params = new URLSearchParams(location.search);
document.documentElement.style.setProperty('--tabbar-offset', '0px');
await prepareFixtureLanguage(params.get('lang') || 'en');
const me = '11111111-1111-4111-8111-111111111111', peer = '22222222-2222-4222-8222-222222222222', id = '33333333-3333-4333-8333-333333333333';
const friend = { id: peer, displayName: params.has('long') ? 'Muhammadali Abdumalik o‘g‘li Abdullayev' : 'Dilnoza', username: 'dilnoza', online: params.has('online'), mmr: 1200, rankTier: 'silver' };
const topic = { id: 'grammar', name: params.has('long') ? 'Ingliz tili grammatikasi va murakkab zamonlarni o‘rganish' : 'English grammar', icon: '', timePerQuestion: 15 };
const creator = { id: me, displayName: 'Ikboljon' }, recipient = { id: peer, displayName: friend.displayName };
const now = Date.now();
const readingMs = Number(params.get('readingMs') || 0);
const imageFor = (number: number) => ({ id: 'essential-image-' + number, width: 128, height: 128, alt: 'Question illustration', essential: true });
function question(number: number): SavedChallengeQuestion { return {
  questionNumber: number, id: 'q' + number, text: number === 1 ? 'Choose the sentence that uses the present perfect correctly.' : 'Which sentence describes an action in progress?',
  options: ['I have visited Samarkand twice.', 'I has visited Samarkand twice.', 'I have visit Samarkand twice.', 'I visited Samarkand tomorrow.'], difficulty: 'easy', type: 'mcq',
  ...(params.has('images') ? { image: imageFor(number) } : {}),
  timeLimitMs: 15000, questionShownAtMs: Date.now(), answersOpenAtMs: Date.now() + readingMs, answerDeadlineMs: Date.now() + readingMs + 15000, answersAvailable: !readingMs,
}; }
const review: SavedChallengeReview[] = [1, 2, 3].map(number => ({ questionNumber: number, id: 'q' + number, text: question(number).text, options: question(number).options,
  correctIndex: 0, explanation: 'The present perfect uses have or has followed by the past participle. Here “have visited” is the correct form.', answerIndex: number === 2 ? 1 : 0, correct: number !== 2, scoreGained: number === 2 ? 0 : 140, timeMs: 1800 }));
let challenge: SavedChallenge = { pacing: { countdownSeconds: 1, roundIntroMs: 300, revealDelayMs: 1500 }, id, status: 'pending', categoryId: topic.id, topicName: topic.name, questionCount: 3,
  createdAt: new Date(now).toISOString(), publishedAt: new Date(now).toISOString(), expiresAt: new Date(now + 72 * 3600000).toISOString(), completedAt: null,
  creator, recipient, myRole: 'recipient', myAttempt: { status: 'not_started', phase: 'idle', score: 0, correct: 0, total: 3, answered: 0, startedAt: null, completedAt: null, completionDeadlineAt: null, questionNumber: 1, question: null, media: null, reveal: null }, opponentAttempt: { status: 'completed' }, result: null };
const state = params.get('state') || 'pending';
if (state === 'draft') { challenge.status = 'draft'; challenge.myRole = 'creator'; challenge.opponentAttempt.status = 'not_started'; }
if (['waiting', 'final', 'expired'].includes(state)) { challenge.myRole = 'creator'; Object.assign(challenge.myAttempt, { status: 'completed', phase: 'ended', score: 280, correct: 2, answered: 3, review: structuredClone(review) }); challenge.opponentAttempt.status = 'not_started'; }
if (state === 'final') { challenge.status = 'completed'; challenge.opponentAttempt = { status: 'completed', score: 420, correct: 3, total: 3, answered: 3, review: review.map(row => ({ ...row, answerIndex: 0, correct: true, scoreGained: 140 })) }; challenge.result = { winnerId: peer, draw: false, creatorScore: 280, recipientScore: 420 }; }
if (state === 'expired') challenge.status = 'expired';
if (['question', 'reading', 'reveal'].includes(state)) {
  Object.assign(challenge.myAttempt, { status: 'in_progress', phase: state === 'question' ? 'answering' : state, question: question(1), startedAt: new Date(now).toISOString(), completionDeadlineAt: new Date(now + 600000).toISOString() });
  if (state === 'reading') { challenge.myAttempt.question!.answersOpenAtMs = now + 10000; challenge.myAttempt.question!.answerDeadlineMs = now + 25000; challenge.myAttempt.question!.answersAvailable = false; }
  if (state === 'reveal') { challenge.myAttempt.reveal = { questionNumber: 1, correctIndex: 0, explanation: review[0].explanation, answerIndex: 0, correct: true, scoreGained: 140, timeMs: 1500, nextAvailableAtMs: now + 1500 }; challenge.myAttempt.answered = 1; challenge.myAttempt.score = 140; }
}
if (state === 'media') Object.assign(challenge.myAttempt, { status: 'in_progress', phase: 'media_ready', question: null, startedAt: new Date(now).toISOString(), media: { questionNumber: 1, questionId: 'q1', image: { id: 'essential-image', width: 128, height: 128, alt: 'Question illustration', essential: true }, deadlineMs: now + 10000 } });
if (params.has('feedback')) {
  challenge.questionCount = 15;
  challenge.pacing = { ...challenge.pacing, revealDelayMs: 1000, roundIntroMs: 1200 };
  const streak = params.get('feedback') === 'sequence' ? 0 : params.get('feedback') === 'streak' ? 2 : 1;
  Object.assign(challenge.myAttempt, { score: streak ? 310 : 0, correct: streak, streak, answered: streak, questionNumber: streak + 1, question: question(streak + 1),
    history: Array.from({ length: streak }, (_, index) => ({ ...question(index + 1), correctIndex: 0, explanation: review[0].explanation,
      answerIndex: 0, correct: true, scoreGained: 310 / streak, timeMs: 1600 })),
  });
}
if (params.has('persist')) { try { const saved = sessionStorage.getItem('saved-challenge-browser'); if (saved) challenge = JSON.parse(saved); } catch { /* Start fresh if fixture storage is unavailable. */ } }
const fixture = { calls: [] as { name: string; payload: Record<string, unknown> }[], failNext: false, loseNextAnswer: false, failMediaAck: params.has('fail-media'), clockSkewMs: 0,
  delays: { question_image: Number(params.get('imageDelay') || 0) } as Record<string, number>,
  expire: () => { challenge.status = 'expired'; challenge.myAttempt.status = 'abandoned'; void useSavedChallengeStore.getState().fetchDetail(id); },
  startFriend: () => { challenge.opponentAttempt.status = 'in_progress'; void useSavedChallengeStore.getState().fetchDetail(id); },
  finishFriend: () => { challenge.status = 'completed'; challenge.opponentAttempt = { status: 'completed', score: 420, correct: 3, total: 3, answered: 3, review: review.map(row => ({ ...row, answerIndex: 0, correct: true, scoreGained: 140 })) }; challenge.result = { winnerId: peer, draw: false, creatorScore: 280, recipientScore: 420 }; void useSavedChallengeStore.getState().fetchDetail(id); },
  getReport: () => useReportStore.getState().target,
  friends: useFriendsStore,
  getChallenge: () => structuredClone(challenge), getStore: () => useSavedChallengeStore.getState(),
  setLivePhase: (phase: 'question' | 'idle') => useGameStore.setState({ phase }),
  getLivePhase: () => useGameStore.getState().phase,
  getLiveSnapshot: () => { const s = useGameStore.getState(); return { phase: s.phase, players: s.players, question: s.currentQuestion, matchId: s.matchId }; },
  seedLiveMatch: () => useGameStore.setState({ phase: 'question', matchId: 'unrelated-live', players: [{userId: 'unrelated',username:'Private live opponent',mmr:777,rankTier:'gold',score:999,hasAnswered:false,connected:true}] }),
};
Object.assign(window, { savedChallengeFixture: fixture });
const reply = () => ({ success: true, challenge: structuredClone(challenge), serverTimeMs: Date.now() + fixture.clockSkewMs });
const save = () => { if (params.has('persist')) sessionStorage.setItem('saved-challenge-browser', JSON.stringify(challenge)); };
const imageCanvas = document.createElement('canvas'); imageCanvas.width = 128; imageCanvas.height = 128;
const imageContext = imageCanvas.getContext('2d')!; imageContext.fillStyle = '#e5f0fa'; imageContext.fillRect(0, 0, 128, 128);
const imageDataUrl = imageCanvas.toDataURL('image/jpeg', .8);
nakama.rpc = (async (name: string, payload: Record<string, unknown>) => {
  fixture.calls.push({ name, payload: structuredClone(payload) });
  const delay = fixture.delays[name === 'saved_challenges' ? String(payload.operation) : name];
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  if (fixture.failNext) { fixture.failNext = false; throw new Error('offline'); }
  if (name === 'get_notifications') return { notifications: [{ id: 'notification', type: 'saved_challenge_completed', title: 'Challenge result', body: '', data: { challengeId: challenge.id, friendName: 'Friend', topicName: topic.name }, actionUrl: null, isRead: false, createdAt: new Date().toISOString() }], unreadCount: 1, nextCursor: null };
  if (name === 'mark_notification_read') return { success: true, unreadCount: 0 };
  if (name === 'get_matchmaking_status') return { phase: 'idle' };
  if (name === 'get_report_reasons') return { reasons: [{ code: 'wrong_answer', labelEn: 'Wrong answer', labelUz: 'Xato javob' }] };
  if (name === 'question_image') return { dataUrl: imageDataUrl };
  if (name === 'get_categories') return { categories: [{ ...topic, questionCount: 3 }] };
  if (name === 'get_challenge_categories') return { categories: [topic] };
  if (name !== 'saved_challenges') return {};
  const a = challenge.myAttempt;
  if (payload.operation === 'list') return { success: true, challenges: [structuredClone(challenge)], openChallenges: challenge.status === 'pending' || challenge.status === 'draft' ? [structuredClone(challenge)] : [], nextCursor: null, serverTimeMs: Date.now() };
  if (payload.operation === 'create') { challenge = { ...challenge, id: crypto.randomUUID(), status: 'draft', creator, recipient, myRole: 'creator', result: null, opponentAttempt: { status: 'not_started' }, myAttempt: { ...a, status: 'not_started', phase: 'idle', score: 0, correct: 0, answered: 0, questionNumber: 1, question: null, reveal: null, review: undefined } }; }
  const beginQuestion = () => {
    a.reveal = null;
    if (params.has('images')) {
      a.question = null; a.phase = 'media_ready';
      a.media = { questionNumber: a.questionNumber, questionId: 'q' + a.questionNumber, image: imageFor(a.questionNumber), deadlineMs: Date.now() + 10000 };
    } else { a.phase = readingMs ? 'reading' : 'answering'; a.question = question(a.questionNumber); }
  };
  if (payload.operation === 'start') { a.status = 'in_progress'; a.startedAt = new Date().toISOString(); beginQuestion(); }
  if (payload.operation === 'media_ready') {
    if (fixture.failMediaAck) { fixture.failMediaAck = false; throw new Error('readiness acknowledgement lost'); }
    a.media = null; a.phase = readingMs ? 'reading' : 'answering'; a.question = question(a.questionNumber);
  }
  if (a.question && a.phase === 'reading' && Date.now() >= a.question.answersOpenAtMs) { a.phase = 'answering'; a.question.answersAvailable = true; }
  if (payload.operation === 'answer' && a.phase !== 'reveal') {
    const selected = Number(payload.answerIndex), correct = selected === 0;
    a.reveal = { questionNumber: a.questionNumber, correctIndex: 0, explanation: review[0].explanation, answerIndex: selected, correct, scoreGained: correct ? 140 : 0, timeMs: 1600, nextAvailableAtMs: Date.now() + 1500 };
    a.score += correct ? 140 : 0; a.correct += correct ? 1 : 0; a.answered++; a.phase = 'reveal';
    if (params.has('feedback') && correct) {
      a.streak = (a.streak || 0) + 1;
      const streakBonus = a.streak === 3 ? 25 : 0;
      a.reveal.scoreGained = 150 + streakBonus;
      a.reveal.scoreBreakdown = { base: 100, speed: 50, streak: streakBonus, total: a.reveal.scoreGained };
      a.reveal.nextAvailableAtMs = Date.now() + challenge.pacing!.revealDelayMs!;
      a.score += a.reveal.scoreGained - 140;
    }
    if (params.has('feedback') && !correct) a.streak = 0;
    a.history = [...(a.history || []), { ...a.question!, ...a.reveal }];
    if (a.answered === challenge.questionCount) { a.status = 'completed'; a.phase = 'ended'; a.question = null; a.reveal = null; a.review = params.has('feedback') ? structuredClone(a.history) : review; }
    save();
    if (fixture.loseNextAnswer) { fixture.loseNextAnswer = false; throw new Error('response lost'); }
  }
  if (payload.operation === 'next') { a.questionNumber++; beginQuestion(); }
  if (payload.operation === 'decline' || payload.operation === 'cancel') { challenge.status = payload.operation === 'decline' ? 'declined' : 'cancelled'; }
  save(); return reply();
}) as typeof nakama.rpc;
useSavedChallengeStore.getState().setOwner(me);
useSavedChallengeStore.setState({ challenges: [structuredClone(challenge)], details: { [challenge.id]: structuredClone(challenge) }, loaded: true });
useCategoryStore.setState({ categories: [topic], isLoading: false });
useFriendsStore.setState({ friends: [friend] });
if (['friends-list', 'people'].includes(params.get('screen') || '')) {
  const noop = async () => {};
  useFriendsStore.setState({
    friends: [friend, { ...friend, id: 'friend-offline', displayName: 'Aziz', username: 'aziz', online: false }],
    currentTab: 'friends', isLoading: false,
    fetchFriends: noop, fetchRequests: noop, fetchBlockedUsers: noop, fetchActivityFeed: noop,
    activityFeed: [{ id: 'activity-1', userId: peer, username: friend.displayName, type: 'match_win', description: 'Ingliz tili grammatikasi mavzusidagi o‘yinda g‘alaba qozondi', timestamp: now }],
  });
}
useGameStore.setState({ phase: 'idle' });
useReportStore.getState().setOwner(me);
if (!location.hash) location.hash = params.get('screen') === 'hub' ? '#/challenges' : params.get('screen') === 'people' ? '#/people' : ['home', 'navigation'].includes(params.get('screen') || '') ? '#/home' : '#/challenges/' + challenge.id;
export function Harness() {
  useViewportMetrics();
  const navigation = useAppNavigation();
  const [dialog, setDialog] = useState(true);
  if (['friends-list', 'people'].includes(params.get('screen') || '')) return <FriendsScreen onBack={() => {}} onOpenPlayer={() => {}} />;
  if (params.get('screen') === 'mode') return <main className="discovery reference-paper"><button onClick={() => setDialog(true)}>Challenge friend</button>{dialog && <ChallengeFriendDialog target={friend} categories={[topic]} isLoadingCategories={false} preferredTopicId={topic.id} liveAvailable={friend.online} onClose={() => setDialog(false)} onSubmit={async (category, mode) => { fixture.calls.push({ name: 'submit-mode', payload: { category, mode } }); setDialog(false); return { ok: true }; }} />}</main>;
  if (params.get('screen') === 'navigation' && navigation.feature === 'notifications') return <NotificationsScreen onBack={navigation.back} onNavigate={destination => { if (destination.kind === 'challenge') navigation.openChallenge(destination.id); }} onOpenSettings={() => {}} />;
  if (params.get('screen') === 'navigation' && navigation.feature !== 'challenges') return <main id="home-screen" className="discovery"><button onClick={() => navigation.openFeature('notifications')}>Notifications</button><SavedChallengeEntry /></main>;
  if (params.get('screen') === 'home' && navigation.feature !== 'challenges') return <main id="home-screen" className="discovery"><div className="discovery-wrap"><SavedChallengeEntry /></div></main>;
  return <><SavedChallengesScreen challengeId={navigation.selectedChallengeId} onBack={navigation.back} onOpen={navigation.openChallenge} onFindFriends={() => navigation.setActiveTab('friends')} />
    {params.has('liveInvite') && <ChallengeModal onAccept={async () => {}} />}
    <ReportDialog onOpenReports={() => {}} /></>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
