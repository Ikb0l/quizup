// Exercises a cold saved review before any live-match enhancement styles load.
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match.css';
import '../src/styles/match-play.css';
import '../src/styles/social.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-clarity.css';
import '../src/styles/history.css';
import '../src/styles/reports.css';
import nakama, { type MatchReviewItem } from '../src/shared/lib/nakama';
import { useMatchHistoryStore, type ArchivedMatch } from '../src/stores/matchHistoryStore';
import { MatchHistoryPanel } from '../src/components/social/MatchHistoryPanel';
import { HistoryReviewModal } from '../src/components/social/HistoryReviewModal';

const match: ArchivedMatch = {
  matchId: 'saved-review-layout', category: 'grammar', mode: 'practice', result: 'completed',
  opponentId: '', opponentName: '', playerScore: 100, opponentScore: 0, mmrChange: 0, newMmr: 1000,
  correctAnswers: 1, totalQuestions: 3, timestamp: Date.now(), reviewAvailable: true,
};
const questions: MatchReviewItem[] = [
  { questionNumber: 1, questionText: 'We would prefer the recordings ___ before they are sent to the editor.', options: ['that checked', 'to be checked', 'to have checked', 'checking'], correctIndex: 1, myAnswerIndex: 1, myCorrect: true, myTimeMs: 4200, explanation: 'Use the passive infinitive: to be checked.' },
  { questionNumber: 2, questionText: 'Which sentence is correct?', options: ['The documents were carefully reviewed by the editor before they were sent to the publisher.', 'The documents was reviewed.', 'The documents reviewing.', 'The documents has reviewed.'], correctIndex: 0, myAnswerIndex: 1, myCorrect: false, myTimeMs: 3200, explanation: 'The plural subject takes were.' },
  { questionNumber: 3, questionText: 'Select the past participle of write.', options: ['written', 'wrote', 'writing', 'writes'], correctIndex: 0, myAnswerIndex: null, myCorrect: false, myTimeMs: null, explanation: '' },
];
if (new URLSearchParams(location.search).has('boolean')) {
  questions[0] = { ...questions[0], questionText: '2 + 2 = 5', options: ['False', 'True'], correctIndex: 0, myAnswerIndex: 0, explanation: '' };
}
nakama.rpc = async <T,>(id: string, payload: unknown = {}) => {
  if (id === 'get_match_archive') return { matches: [match], total: 1, nextCursor: null } as T;
  if (id !== 'get_match_review') throw new Error('Unexpected review fixture RPC: ' + id);
  const filtered = (payload as { incorrectOnly?: boolean }).incorrectOnly ? questions.filter(item => !item.myCorrect) : questions;
  return { matchId: match.matchId, summary: match, reviewAvailable: true, questions: filtered, total: filtered.length, revealedTotal: questions.length, nextOffset: null } as T;
};
useMatchHistoryStore.getState().setOwner('review-layout-owner');
await changeLanguage(new URLSearchParams(location.search).get('lang') || 'en');
const historyList = new URLSearchParams(location.search).has('history');
createRoot(document.getElementById('root')!).render(historyList ? <main className="discovery arena reference-paper">
  <MatchHistoryPanel userId="review-layout-owner" onOpenPlayer={() => {}} />
</main> : <>
  <main className="discovery arena reference-paper" style={{ padding: 24 }}><button type="button" className="duel-button" onClick={() => void useMatchHistoryStore.getState().openReview(match)}>Open saved review</button></main>
  <HistoryReviewModal topicName="English Grammar" onOpenPlayer={() => {}} />
</>);
