import { useEffect, useState } from 'react';
import { QuestionCard } from './QuestionCard';
import { QuestionRenderer } from './questions/QuestionRenderer';

interface Preview {
  questionText: string;
  questionType: string;
  options: string[];
  correctIndex: number;
  passageText?: string;
  image?: { dataUrl?: string; alt?: string } | null;
}
// Anonymous rendering surface: receives authored content from its parent only.
// It never initializes App, authenticates, or reads the player's account.
export default function AdminQuestionPreview() {
  const [question, setQuestion] = useState<Preview | null>(null);
  const [reading, setReading] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const origin = new URLSearchParams(location.search).get('parentOrigin');
    if (!origin) return;
    const receive = (event: MessageEvent) => {
      if (
        event.source !== parent ||
        event.origin !== origin ||
        event.data?.type !== 'question-preview'
      )
        return;
      const q = event.data.question;
      if (
        !q ||
        typeof q.questionText !== 'string' ||
        !Array.isArray(q.options) ||
        q.options.length > 6 ||
        q.options.some((v: unknown) => typeof v !== 'string')
      )
        return;
      setQuestion(q);
      setReading(true);
      setSelected(null);
      setGeneration((v) => v + 1);
    };
    window.addEventListener('message', receive);
    parent.postMessage({ type: 'question-preview-ready' }, origin);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setReading(false), 2000);
    return () => clearTimeout(timer);
  }, [generation]);
  if (!question)
    return (
      <div className="min-h-screen bg-[#0a0b0d] text-white p-8 text-center">
        Your question will appear here.
      </div>
    );
  return (
    <main className="min-h-screen bg-[#0a0b0d] text-white p-4 overflow-x-hidden">
      <div className="mb-5 text-xs text-slate-400 text-center">
        {reading ? 'Read the question' : 'Choose an answer'}
      </div>
      {question.passageText && (
        <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sm text-slate-200 mb-4 p-3 border border-slate-700 rounded-lg">
          {question.passageText}
        </div>
      )}
      <QuestionCard
        question={question.questionText || 'Write your question'}
        compact
      />
      {question.image?.dataUrl?.startsWith('data:image/jpeg;base64,') && (
        <img
          src={question.image.dataUrl}
          alt={question.image.alt || ''}
          className="w-full max-h-56 object-contain my-4"
        />
      )}
      {!reading &&
        (selected === null ? (
          <QuestionRenderer
            key={generation}
            mode="answer"
            isLocked={false}
            selectedAnswerIndex={null}
            answerSubmitted={false}
            onSelectAnswer={setSelected}
            question={{
              text: question.questionText,
              options: question.options,
              type: question.questionType,
            }}
            compact
            visualStyle="modernClassic"
          />
        ) : (
          <QuestionRenderer
            key={generation}
            mode="reveal"
            revealPhase="reveal"
            correctIndex={question.correctIndex}
            myAnswerIndex={selected}
            question={{
              text: question.questionText,
              options: question.options,
              type: question.questionType,
            }}
            compact
            visualStyle="modernClassic"
          />
        ))}
      {reading && (
        <div className="mt-8 h-1 rounded-full bg-slate-700 overflow-hidden">
          <div className="h-full bg-[#ff4958] animate-pulse w-1/2" />
        </div>
      )}
    </main>
  );
}
