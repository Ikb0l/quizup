import '../../styles/app-styles.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createStore } from 'zustand';
import { MatchAnswers, MatchScoreboard, MatchShell, QuestionContent } from './MatchUI';
import { SessionContext, type MatchSessionState } from '../../hooks/useMatchSession';
import { useGameStore } from '../../stores/gameStore';
import { createSessionClocks } from '../../lib/gameplay/matchClockStore';
import { seedQuestionPreviewImage } from '../../shared/lib/questionImageCache';
import { questionLayoutIssues } from '../../lib/gameplay/questionLayoutFit';
import { useViewportMetrics } from '../../hooks/useViewportMetrics';
import type { QuestionImage } from '../../shared/types/game';
import '../../styles/match-sequence.css';
import '../../styles/match-enhancements.css';

interface Preview {
  questionText: string;
  questionType: string;
  options: string[];
  correctIndex: number;
  passageText?: string;
  image?: (QuestionImage & { dataUrl?: string }) | null;
}
// An isolated presentation session: no authentication, live match mutations or RPCs.
export default function AdminQuestionPreview() {
  useViewportMetrics();
  const surface = useRef<HTMLDivElement>(null);
  const [packet, setPacket] = useState<{ question: Preview; token: string; generation: number } | null>(null);
  const [reading, setReading] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const origin = new URLSearchParams(location.search).get('parentOrigin');
  const session = useMemo(() => {
    const store = createStore<MatchSessionState>(() => ({
      ...useGameStore.getInitialState(),
      matchId: 'admin-preview', isSpectator: true, phase: 'question',
      players: [
        { userId: 'preview-left', username: 'Player one', score: 0, connected: true, hasAnswered: false, mmr: 1200, rankTier: 'silver' },
        { userId: 'preview-right', username: 'Player two', score: 0, connected: true, hasAnswered: false, mmr: 1200, rankTier: 'silver' },
      ],
      submitAnswer: async () => {}, openLeavePrompt: () => {}, consumePendingQuestion: () => {},
    }));
    return { store, clocks: createSessionClocks(store) };
  }, []);
  useEffect(() => {
    if (!origin) return;
    const receive = (event: MessageEvent) => {
      if (event.source !== parent || event.origin !== origin || event.data?.type !== 'question-preview') return;
      const q = event.data.question as Preview;
      if (!q || typeof q.questionText !== 'string' || !Array.isArray(q.options)
        || q.options.length < 2 || q.options.length > 6
        || q.options.some((value: unknown) => typeof value !== 'string') || typeof event.data.token !== 'string') return;
      if (q.image && (!q.image.id || !q.image.dataUrl || !seedQuestionPreviewImage(q.image.id, q.image.dataUrl))) return;
      setPacket(previous => ({ question: q, token: event.data.token, generation: (previous?.generation || 0) + 1 }));
      setReading(true);
      setSelected(null);
    };
    window.addEventListener('message', receive);
    parent.postMessage({ type: 'question-preview-ready' }, origin);
    return () => window.removeEventListener('message', receive);
  }, [origin]);
  useEffect(() => {
    const timer = setTimeout(() => setReading(false), 2000);
    return () => clearTimeout(timer);
  }, [packet]);
  useEffect(() => {
    if (!packet || reading || !origin) return;
    let active = true;
    let fontsReady = false;
    const measure = () => {
      if (active && fontsReady && surface.current) parent.postMessage({
        type: 'question-preview-fit', token: packet.token,
        issues: questionLayoutIssues(surface.current), width: innerWidth, height: innerHeight,
      }, origin);
    };
    void document.fonts.ready.then(() => { fontsReady = true; measure(); });
    const observer = new ResizeObserver(measure);
    if (surface.current) observer.observe(surface.current);
    return () => { active = false; observer.disconnect(); };
  }, [packet, reading, selected, origin]);
  if (!packet) return <div className="min-h-screen bg-[#0a0b0d] text-white p-8 text-center">Your question will appear here.</div>;
  const question = packet.question;
  return <SessionContext.Provider value={session}>
    <div ref={surface}>
      <MatchShell title="Player preview" className="duel-live duel--question" reading={reading}>
        <MatchScoreboard seconds={reading ? undefined : 30} timeLimitMs={30000} />
        <QuestionContent text={question.questionText} passage={question.passageText} image={question.image}>
          {reading ? <div className="match-reading-space"><div className="match-reading-space__hint">Read the question</div></div>
            : <MatchAnswers options={question.options} selected={selected} correct={selected === null ? undefined : question.correctIndex}
                showScores onAnswer={setSelected} feedback={<span>{selected === null ? 'Choose an answer' : 'Answer revealed'}</span>} />}
        </QuestionContent>
      </MatchShell>
    </div>
  </SessionContext.Provider>;
}
