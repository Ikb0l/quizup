import type { ScoreBreakdown } from '../src/lib/gameplay/matchFeedback';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match.css';
import '../src/styles/match-entry.css';
import '../src/styles/match-play.css';
import '../src/styles/match-motion.css';
import '../src/styles/match-experience.css';
import '../src/styles/expressive-fonts.css';
import '../src/styles/match-live.css';
import '../src/styles/match-sequence.css';
import { CountdownScreen, QuestionScreen, RevealScreen, RoundIntroScreen, ResultsScreen } from '../src/screens/game/GameScreens';
import { useAuthStore } from '../src/stores/authStore';
import { useCategoryStore } from '../src/stores/categoryStore';
import { useGameStore } from '../src/stores/gameStore';
import { useNotificationStore } from '../src/stores/notificationStore';
import { useSeasonStore } from '../src/stores/seasonStore';
import { useProgressionStore } from '../src/stores/progressionStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import nakama, { type QuestionData } from '../src/shared/lib/nakama';
import type { OwnerSnapshot, PublicProgression, Receipt } from '../src/shared/types/progression';
import { gameSounds } from '../src/lib/audio/useSoundEffects';
import { useAppAudio } from '../src/lib/audio/useAppAudio';
import { soundManager } from '../src/lib/audio/SoundManager';
import { ReconnectLeaveOverlay } from '../src/overlays/GameOverlays';
import { EXTRA_FRAME_IDS } from '../src/components/progression/cosmeticAssets';
import { SEASON_COSMETICS } from '../../server/src/shared/season-cosmetics';

const params = new URLSearchParams(location.search);
// Preview fixtures must not overwrite the user's app account/preferences.
useAuthStore.persist.setOptions({ name: 'match-preview-auth' });
useSettingsStore.persist.setOptions({ name: 'match-preview-settings' });
await prepareFixtureLanguage(params.get('lang') || 'en');
const userId = '11111111-1111-4111-8111-111111111111', opponentId = '22222222-2222-4222-8222-222222222222';
nakama.getSession = () => ({ user_id: userId } as NonNullable<ReturnType<typeof nakama.getSession>>);
const avatar = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#72848a"/><circle cx="50" cy="38" r="18" fill="#ebdfc5"/><path d="M15 100V90a35 35 0 0 1 70 0v10" fill="#ebdfc5"/></svg>');
useAuthStore.setState({ user: { userId, username: 'learner', displayName: 'A learner with a long display name', telegramId: 0, photoUrl: avatar, profile: { mmr: 1200, peakMmr: 1200, gamesPlayed: 5, wins: 3, losses: 2, draws: 0, rankTier: 'silver' } } });
const refreshAccountProfile = useAuthStore.getState().refreshProfile;
useAuthStore.setState({ refreshProfile: async () => {} });
// Authenticate before installing the synthetic match, just as the live app
// does. A sign-in transition intentionally clears a previous account's game.
if (params.has('app')) useAuthStore.setState({ isAuthenticated: true, checkStoredSession: async () => true });
useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, reducedMotion: false, showTimer: true, soundEffectsEnabled: false, musicEnabled: false } });
useCategoryStore.setState({ categories: [{ id: 'english', databaseId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'English vocabulary', icon: 'book', iconUrl: '/art/grammar-cover.webp' }] });
useGameStore.setState({ matchId: 'sequence-fixture', phase: 'countdown', connectionState: 'connected', serverTimeOffsetMs: 0, estimatedRttMs: 0, matchCategory: 'english', matchMode: params.has('practice') ? 'practice' : 'ranked', queueMode: params.has('practice') ? 'practice' : 'ranked', isSpectator: params.has('spectator'), players: [{ userId, username: 'A learner with a long display name', avatarUrl: avatar, mmr: 1200, rankTier: 'silver', score: 230, hasAnswered: false, connected: true }, { userId: opponentId, username: 'Another learner', avatarUrl: avatar, mmr: 1180, rankTier: 'silver', score: 190, hasAnswered: false, connected: true }], countdown: 20, countdownStartedAtMs: Date.now(), countdownEndsAtMs: Date.now() + 20000 });
const identity = (id: string, coverId: string): PublicProgression => ({ enabled: true, visible: true, userId: id, revision: 1, overall: { xp: 1200, level: 7, levelStartXp: 900, nextLevelXp: 1350, xpIntoLevel: 300, xpRemaining: 150, maxLevel: 100 }, title: { id: 'curious_mind', instanceId: 'curious_mind', kind: 'title', name: { en: 'Curious Mind', uz: 'Qiziquvchan ong' }, description: { en: '', uz: '' }, requirement: { en: '', uz: '' }, asset: null, owned: true, equipped: true, topicId: null, topicName: null }, frame: { id: 'coral_outline', instanceId: 'coral_outline', kind: 'frame', name: { en: '', uz: '' }, description: { en: '', uz: '' }, requirement: { en: '', uz: '' }, asset: null, owned: true, equipped: true, topicId: null, topicName: null }, cover: { id: coverId, instanceId: coverId, kind: 'cover', name: { en: '', uz: '' }, description: { en: '', uz: '' }, requirement: { en: '', uz: '' }, asset: null, owned: true, equipped: true, topicId: null, topicName: null }, featured: [], canViewTopics: false, canViewAchievements: false });
const publicPlayer = useProgressionStore.getState().publicPlayer;
useProgressionStore.setState({ ownerId: userId, publicPlayers: { [userId + ':identity']: identity(userId, 'open_library'), [opponentId + ':identity']: identity(opponentId, 'constellation') }, publicPlayer: async () => {} });
let submitted = 0;
const soundEvents: string[] = [];
for (const name of ['onStreak', 'onTimeWarning', 'onAnswerCorrect', 'onAnswerWrong'] as const) {
  const original = gameSounds[name];
  gameSounds[name] = (tier?: number, gain?: number) => { soundEvents.push(name); original(tier, gain); };
}
nakama.submitAnswer = async () => { submitted++; };
const scores = { [userId]: 230, [opponentId]: 190 };
const question = (number = 5, now = Date.now()): QuestionData => ({ questionNumber: number, totalQuestions: 7, question: { id: 'fixture-' + number, text: 'Which word best completes this sentence?', options: [], difficulty: 'easy' }, timeLimit: 10, timeLimitMs: 10000, questionShownAtMs: now, answersOpenAtMs: now + 2000, questionStartTimeMs: now + 2000, serverTimeMs: now, answersAvailable: false, scores });
let pending: QuestionData | null = null;
let imageRequests = 0;
const originalRpc = nakama.rpc.bind(nakama);
const fixture = {
  frames: ['coral_outline', 'laurel', 'scholar', 'centennial', ...EXTRA_FRAME_IDS, ...SEASON_COSMETICS.filter(item => item.kind === 'frame').map(item => item.id)],
  auth: useAuthStore,
  restoreAccountRefresh() { useAuthStore.setState({ refreshProfile: refreshAccountProfile }); },
  mediaDelay: 0,
  identityReads: [] as string[],
  progression: useProgressionStore,
  soundEvents,
  gameSounds,
  async audio(enabled = true) {
    fixture.settings({ soundEffectsEnabled: enabled });
    const ready = soundManager.init();
    soundManager.unlock();
    await ready;
  },
  settings(values: Partial<ReturnType<typeof useSettingsStore.getState>['settings']>) { useSettingsStore.setState(state => ({ settings: { ...state.settings, ...values } })); },
  acknowledge(opponent = false) { useGameStore.getState().handleOpponentAnswered({ userId: opponent ? opponentId : userId, questionNumber: useGameStore.getState().currentQuestion?.questionNumber }); },
  submission(fail = false) { nakama.submitAnswer = async () => { submitted++; if (fail) throw new Error('Fixture transport failure'); }; },
  start({ number = 5, total = 7, limit = 10000, mine = 230, theirs = 190, long = false, passage = false } = {}) {
    pending = question(number);
    pending.totalQuestions = total;
    pending.timeLimitMs = limit; pending.timeLimit = limit / 1000;
    pending.scores = { [userId]: mine, [opponentId]: theirs };
    if (long) pending.question.text = 'Read each choice carefully. '.repeat(12);
    if (passage) pending.question.passage = 'Learning a language is a daily habit. '.repeat(90);
    useGameStore.getState().handleQuestion(pending);
  },
  reveal({ correct = true, streak = 3, points = 165, opponentPoints = 0, timeout = false, breakdown = undefined as ScoreBreakdown | undefined } = {}) {
    const state = useGameStore.getState(), current = state.currentQuestion!;
    const mineBefore = current.scores?.[userId] || 0, theirsBefore = current.scores?.[opponentId] || 0;
    state.handleReveal({ questionNumber: current.questionNumber, stage: current.stage, overtimeBlock: current.overtimeBlock,
      blockLength: current.blockLength, blockQuestionNumber: current.blockQuestionNumber,
      correctIndex: 0, explanation: 'The first choice fits the sentence.', playerResults: {
      [userId]: { answerIndex: timeout ? null : correct ? 0 : 1, correct: !timeout && correct, scoreGained: !timeout && correct ? points : 0, scoreBreakdown: !timeout && correct ? breakdown : undefined, totalScore: mineBefore + (!timeout && correct ? points : 0), streak: !timeout && correct ? streak : 0, timeMs: timeout ? null : 1200 },
      [opponentId]: { answerIndex: opponentPoints > 0 ? 0 : 1, correct: opponentPoints > 0, scoreGained: opponentPoints, totalScore: theirsBefore + opponentPoints, streak: opponentPoints > 0 ? 1 : 0, timeMs: 1800 },
    } });
  },
  get imageRequests() { return imageRequests; },
  image(mode = 'ok', width = 800, height = 500) {
    imageRequests = 0;
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#9dccdf'; context.fillRect(0, 0, width, height);
    context.fillStyle = '#487952'; context.beginPath(); context.moveTo(0, height); context.lineTo(width / 2, height / 4); context.lineTo(width, height); context.fill();
    const dataUrl = canvas.toDataURL('image/jpeg');
    nakama.rpc = async <T,>(id: string, payload?: object): Promise<T> => {
      if (id !== 'question_image') return originalRpc<T>(id, payload);
      imageRequests++;
      if (mode === 'retry' && imageRequests === 1) throw new Error('Offline');
      return { dataUrl } as T;
    };
    pending = question((useGameStore.getState().currentQuestion?.questionNumber || 4) + 1);
    pending.question.text = 'Which natural landform is shown in this picture?';
    pending.question.image = { id: crypto.randomUUID(), width, height, alt: 'A steep green peak rising above a valley' };
    useGameStore.getState().handleQuestion(pending);
  },
  get submitted() { return submitted; },
  round(number = 5) { useGameStore.getState().handleRoundIntro({ questionNumber: number, totalQuestions: 7, category: 'english', startsAtMs: Date.now(), endsAtMs: Date.now() + 1200, serverTimeMs: Date.now(), scores }); },
  read(autoRelease = false, number = 5) { pending = question(number); useGameStore.getState().handleQuestion(pending); if (autoRelease) window.setTimeout(() => fixture.release(), 2000); },
  release() { if (pending) useGameStore.getState().handleQuestion({ ...pending, serverTimeMs: Date.now(), answersAvailable: true, question: { ...pending.question, options: ['A first choice', 'A second choice', 'A third choice', 'A fourth choice'] } }); },
  reconnect() { const now = Date.now() - 5000; pending = question(6, now); fixture.release(); },
  legacy() { const value = question(7); const { questionShownAtMs, answersOpenAtMs, answersAvailable, ...legacy } = value; void questionShownAtMs; void answersOpenAtMs; void answersAvailable; useGameStore.getState().handleQuestion({ ...legacy, questionStartTimeMs: Date.now(), question: { ...legacy.question, options: ['One', 'Two', 'Three', 'Four'] } }); },
  results(outcome = 'win') { useGameStore.setState({ phase: 'results', matchResult: { winnerId: outcome === 'draw' ? null : outcome === 'win' ? userId : opponentId, isDraw: outcome === 'draw', finalScores: outcome === 'loss' ? { [userId]: 190, [opponentId]: 230 } : outcome === 'draw' ? { [userId]: 230, [opponentId]: 230 } : scores, mmrChanges: {}, playerStats: { [userId]: { correctAnswers: 5, totalAnswers: 7, averageTime: 3200 } } } }); },
  richResults(outcome = 'loss') {
    fixture.results(outcome);
    useGameStore.setState(state => ({
      matchResult: { ...state.matchResult!, rematchAvailable: true, rematchExpiresAt: Date.now() + 60_000, mmrChanges: {
        [userId]: { oldMmr: 1200, newMmr: 1188, change: -12, newRankTier: 'silver' },
        [opponentId]: { oldMmr: 1180, newMmr: 1192, change: 12, newRankTier: 'silver' },
      } },
      questionHistory: [{ questionId: 'fixture-1', questionNumber: 1, questionText: 'Which word best completes this sentence?', options: ['A first choice', 'A second choice'], correctIndex: 0, explanation: 'The first choice fits the sentence.', myAnswerIndex: 1, myCorrect: false, myTimeMs: 3200, opponentAnswerIndex: 0, opponentCorrect: true }],
    }));
    const snapshot: OwnerSnapshot = { schemaVersion: 1, enabled: true, status: 'ready', epochId: 'sequence', revision: 1, startedAt: null, overall: { xp: 1200, level: 7, levelStartXp: 900, nextLevelXp: 1350, xpIntoLevel: 300, xpRemaining: 150, maxLevel: 100 }, selections: { titleId: null, frameId: null, coverId: null, showcaseIds: [] }, preferences: { showPublicProgression: true, topicProgressVisibility: 'friends', achievementCollectionVisibility: 'friends', celebrationsEnabled: false, achievementNotifications: false }, counters: {}, pendingCount: 0, unseenCount: 0, daily: { earned: 50, cap: 3000, secondaryEarned: 0, secondaryCap: 1000, bonusGranted: false, resetsAt: '2026-09-25T00:00:00Z' }, nextMilestone: null, featured: [] };
    const receipt: Receipt = { schemaVersion: 1, sourceId: 'sequence-receipt', matchId: 'sequence-fixture', status: 'applied', reason: null, rulesVersion: 'fixture', catalogueVersion: 'fixture', revision: 1, completedAt: '2026-09-24T12:00:00Z', overall: { xpBefore: 1200, xpAfter: 1238, delta: 38, levelBefore: 7, levelAfter: 7, levelStartXp: 900, nextLevelXp: 1350, xpRemaining: 112 }, components: [], topics: [], unlocks: [], limitations: [] };
    useProgressionStore.setState({ ownerId: userId, snapshot, receipts: { 'match:sequence-fixture': receipt }, receipt: async () => receipt });
  },
  reducedMotion(value = true) { useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: value } })); },
  hideIdentity() { useProgressionStore.setState(state => ({ publicPlayers: Object.fromEntries(Object.entries(state.publicPlayers).map(([key, value]) => [key, { ...value, visible: false }])) })); },
  cosmetics(frameId: string, coverId: string) {
    // The real app establishes its account after fixture initialization and can
    // clear the identity cache. Seed both players after that lifecycle as well.
    useProgressionStore.setState(state => ({ publicPlayers: Object.fromEntries([userId, opponentId].map(id => {
      const value = state.publicPlayers[id + ':identity'] || identity(id, coverId);
      return [id + ':identity', { ...value, frame: { ...value.frame!, id: frameId, instanceId: frameId }, cover: { ...value.cover!, id: coverId, instanceId: coverId } }];
    })) }));
  },
  media(delay = 0) {
    fixture.mediaDelay = delay;
    const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8;
    const context = canvas.getContext('2d')!; context.fillStyle = '#587b94'; context.fillRect(0, 0, 8, 8);
    const dataUrl = canvas.toDataURL('image/jpeg');
    nakama.rpc = async <T,>(_id: string, payload?: object) => {
      if (fixture.mediaDelay) await new Promise(resolve => setTimeout(resolve, fixture.mediaDelay));
      return { ref: (payload as { ref: string }).ref, dataUrl, width: 8, height: 8 } as T;
    };
    useProgressionStore.setState(state => ({ publicPlayers: Object.fromEntries(Object.entries(state.publicPlayers).map(([key, value]) => [key, { ...value, cover: null }])) }));
    useGameStore.setState(state => ({ players: state.players.map(player => ({ ...player, avatarUrl: 'profile-media:' + player.userId + ':avatar:33333333-3333-4333-8333-333333333333', customCoverUrl: 'profile-media:' + player.userId + ':cover:44444444-4444-4444-8444-444444444444' })) }));
  },
  game: useGameStore,
  notifications: useNotificationStore,
  seasons: useSeasonStore,
  nakama,
};
Object.assign(window, { matchSequenceFixture: fixture });
if (params.has('identityReads')) {
  useProgressionStore.setState({ publicPlayer, publicPlayers: {}, publicErrors: {} });
  const identityDelay = Math.max(0, Number(params.get('identityDelay')) || 0);
  nakama.rpc = async <T,>(id: string, payload?: object) => {
    if (id !== 'get_player_progression') throw new Error('Unexpected identity fixture RPC: ' + id);
    const target = (payload as { userId: string }).userId;
    fixture.identityReads.push(target);
    if (params.has('identityError')) throw new Error('Identity temporarily unavailable');
    if (identityDelay) await new Promise(resolve => setTimeout(resolve, identityDelay));
    else await Promise.resolve();
    return identity(target, target === userId ? 'open_library' : 'constellation') as T;
  };
}
if (params.has('round')) fixture.round();
if (params.has('read')) fixture.read(params.has('auto'));
if (params.has('results')) {
  if (params.has('rich')) fixture.richResults(params.get('results') || 'loss');
  else fixture.results(params.get('results') || 'win');
}
if (params.has('reconnectIntro')) useGameStore.setState({ countdownStartedAtMs: Date.now() - 1800, countdownEndsAtMs: Date.now() + 200 });
export function Fixture() {
  useViewportMetrics();
  useAppAudio();
  const phase = useGameStore(state => state.phase);
  return <>
    {phase === 'countdown' ? <CountdownScreen /> : phase === 'round_intro' ? <RoundIntroScreen /> : phase === 'reveal' ? <RevealScreen /> : phase === 'results' ? <ResultsScreen /> : <QuestionScreen />}
    {params.has('conduct') && <ReconnectLeaveOverlay />}
  </>;
}
if (params.has('app')) {
  // Exercise the real lazy screen routing with fixture state and no backend.
  useCategoryStore.setState({ fetchCategories: async () => {} });
  nakama.rpc = () => new Promise(() => {});
  const { default: App } = await import('../src/App');
  createRoot(document.getElementById('root')!).render(<App />);
} else {
  createRoot(document.getElementById('root')!).render(<Fixture />);
}
