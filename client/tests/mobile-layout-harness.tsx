import { useState } from 'react';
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
import '../src/styles/social.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/people-rankings.css';
import '../src/styles/player-follows.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-motion.css';
import '../src/styles/product-clarity.css';
import { ChallengeFriendDialog } from '../src/components/ChallengeFriendDialog';
import { PlayerActions } from '../src/components/social/PlayerActions';
import { QuestionScreen, RevealScreen, CountdownScreen, ResultsScreen } from '../src/screens/game/GameScreens';
import { AnimatedNumber } from '../src/components/ui/AnimatedNumber';
import { Button } from '../src/components/ui/Button';
import { useAuthStore } from '../src/stores/authStore';
import { SearchingScreen } from '../src/components/game/SearchingScreen';
import { useGameStore } from '../src/stores/gameStore';
import { useFriendsStore } from '../src/stores/friendsStore';
import { useSettingsStore } from '../src/stores/settingsStore';
import { TabBar } from '../src/components/ui/TabBar';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import { ReviewAnswersModal } from '../src/components/ui/ReviewAnswersModal';
import { useAppAudio } from '../src/lib/audio/useAppAudio';
import nakama from '../src/shared/lib/nakama';
import type { Category } from '../src/shared/types/game';

const categories: Category[] = [{ id: 'english', name: 'English', icon: 'book' },
  ...Array.from({ length: 12 }, (_, i) => ({ id: 'topic-' + i, name: 'Practice topic ' + (i + 1), icon: 'book', parentId: 'english' }))];
await prepareFixtureLanguage('en');
const params = new URLSearchParams(location.search);
const scenario = params.get('scenario');
useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, reducedMotion: false, showTimer: true,
  soundEffectsEnabled: params.get('effects') !== 'off', musicEnabled: params.get('music') === 'on' } });
useFriendsStore.setState({ friends: [{ id: 'friend', username: 'Learning friend', displayName: 'Learning friend', online: true, mmr: 1000 }] });
if (scenario) {
  useGameStore.setState({
    phase: scenario === 'search' ? 'searching' : scenario === 'intro' ? 'countdown' : scenario === 'missing-reveal' ? 'reveal' : 'question',
    connectionState: 'connected', matchMode: 'ranked', timeLimitMs: 56000,
    countdown: 30, searchStartTime: Date.now(),
    players: ['Learner', 'Learning friend'].map((username, i) => ({ userId: 'player-' + i, username, mmr: 1000, rankTier: 'bronze', score: 0, connected: true, hasAnswered: false })),
    currentQuestion: {
      questionNumber: 1, totalQuestions: 5, timeLimit: 56, timeLimitMs: 56000, questionStartTimeMs: Date.now(), serverTimeMs: Date.now(), scores: {},
      question: { id: 'question-1', difficulty: 'easy', text: 'Choose the word that completes the sentence.', options: ['First answer', 'Second answer', 'Third answer', 'Fourth answer'],
        ...(scenario === 'passage' ? { passage: 'A reader studies a long passage. '.repeat(60) } : {}) },
    },
  });
  nakama.submitAnswer = async () => {};
  window.addEventListener('mobile-qa-reveal', () => useGameStore.getState().handleReveal({
    questionNumber: 1, correctIndex: 0, explanation: 'The first answer completes the sentence.', playerResults: {
      'player-0': { answerIndex: 0, correct: true, scoreGained: 150, totalScore: 150, streak: 1, timeMs: 1200 },
      'player-1': { answerIndex: 1, correct: false, scoreGained: 0, totalScore: 0, streak: 0, timeMs: 1800 },
    },
  }));
  window.addEventListener('mobile-qa-muted-next', () => {
    useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, soundEffectsEnabled: false } });
    useGameStore.setState({ phase: 'question', selectedAnswer: null, answerSubmitted: false, lastReveal: null });
  });
  if (scenario.startsWith('missing-')) useGameStore.setState({ currentQuestion: null });
}
if (scenario === 'results') {
  useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, autoQueue: false } });
  useAuthStore.setState({ user: { userId: 'player-0', displayName: 'Learner', username: 'learner', telegramId: 0, photoUrl: '', profile: { mmr: 1000, peakMmr: 1000, gamesPlayed: 1, wins: 1, losses: 0, draws: 0, rankTier: 'bronze' } }, refreshProfile: async () => {} });
  useGameStore.setState({ phase: 'finished', connectionState: 'connected', matchResult: {
    winnerId: 'player-0', isDraw: false, finalScores: { 'player-0': 111, 'player-1': 70 },
    mmrChanges: {}, playerStats: {}, rematchAvailable: true, rematchExpiresAt: Date.now() + 600000,
  }, questionHistory: [{ questionNumber: 1, questionText: 'Choose the matching word.', options: ['First', 'Second', 'Third', 'Fourth'], correctIndex: 0, myAnswerIndex: 0, myCorrect: true, myTimeMs: 1200 }] });
}
export function Fixture() {
  useViewportMetrics();
  useAppAudio();
  const phase = useGameStore(state => state.phase);
  const [open, setOpen] = useState(false), [sent, setSent] = useState('');
  const [counter, setCounter] = useState(1000);
  const [pending, setPending] = useState(false);
  if (scenario === 'controls') return <main style={{ display: 'grid', justifyItems: 'start', gap: 24, padding: 24, color: '#202530' }}>
    <Button size="lg" loading={pending} onClick={() => { setPending(true); setCounter(value => value + 1); }}>Join tournament</Button>
    <button onClick={() => setPending(false)}>Finish request</button>
    <button onClick={() => useSettingsStore.getState().updateSetting('reducedMotion', !useSettingsStore.getState().settings.reducedMotion)}>Toggle motion</button>
    <output aria-label="Actions sent">{counter - 1000}</output>
  </main>;
  if (scenario === 'counter') return <main>
    <AnimatedNumber value={counter} duration={1000} />
    <button onClick={() => setCounter(value => value + 250)}>Increase</button>
    <button onClick={() => useSettingsStore.getState().updateSetting('reducedMotion', !useSettingsStore.getState().settings.reducedMotion)}>Toggle motion</button>
  </main>;
  if (scenario === 'results') return <ResultsScreen />;
  if (scenario === 'review') return <ReviewAnswersModal isOpen onClose={() => {}} questionHistory={[{
    questionNumber: 1, questionText: 'Choose the word that completes the sentence.',
    options: ['This answer is a complete sentence, with enough text to wrap naturally.', 'A shorter answer', 'Another possibility', 'The final option'],
    correctIndex: 0, myAnswerIndex: 1, myCorrect: false, myTimeMs: 1200,
    opponentAnswerIndex: 0, opponentCorrect: true, explanation: 'A detailed explanation. '.repeat(15),
  }]} />;
  if (scenario) return phase === 'searching' ? <SearchingScreen /> : phase === 'countdown' ? <CountdownScreen /> : phase === 'reveal' ? <RevealScreen /> : <QuestionScreen />;
  return <><main id="people-screen" className="discovery arena social-page content-scrollable">
    <div className="discovery-wrap"><header className="discovery-header"><h1>Friends</h1></header>
      <section className="people-feature"><h2>Learning friend</h2>
        <div className="social-actions"><button className="duel-button" onClick={() => setOpen(true)}>Challenge</button>
          {open && <ChallengeFriendDialog target={{ id: 'friend', displayName: 'Learning friend' }} categories={categories}
            isLoadingCategories={false} preferredTopicId={null} onClose={() => setOpen(false)}
            onSubmit={async id => { setSent(id); setOpen(false); return { ok: true }; }} />}
        </div><output aria-label="Sent challenge">{sent}</output>
        <PlayerActions player={{ id: 'other-player', displayName: 'Another player' }} />
      </section>
    </div>
  </main><TabBar activeTab="friends" onTabChange={() => {}} /></>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
