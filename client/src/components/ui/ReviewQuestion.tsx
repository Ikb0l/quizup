import type { Ref } from 'react';
import { QuestionImage } from '../game/QuestionImage';
import { useTranslation } from 'react-i18next';
import type { MatchReviewItem } from '../../shared/lib/nakama';
import { MatchAnswers } from '../game/MatchUI';
import { CheckIcon, XIcon, FlagIcon } from './Icons';
import { useReportStore } from '../../stores/reportStore';
import '../../styles/review-answers.css';

export function ReviewQuestion({ item, matchId, showOpponentAnswers = false, hintRef }: { hintRef?: Ref<HTMLSpanElement>; item: MatchReviewItem; matchId?: string | null; showOpponentAnswers?: boolean }) {
  const { t } = useTranslation();
  return <article className="duel-review-card" data-result={item.myCorrect ? 'correct' : item.myAnswerIndex == null || item.myAnswerIndex < 0 ? 'unanswered' : 'wrong'}>
    <div className="duel-review-card__header">
      <strong>{t('results.questionNumber', { number: item.questionNumber })}</strong>
      <span>{item.myCorrect ? <CheckIcon size={17} /> : <XIcon size={17} />}
        {t(item.myCorrect ? 'results.correct' : item.myAnswerIndex == null || item.myAnswerIndex < 0 ? 'matchUi.noAnswer' : 'results.wrong')}
      </span>
    </div>
    {item.passage && <details className="duel-passage"><summary>{t('matchUi.readingPassage')}</summary><div>{item.passage}</div></details>}
    <h3>{item.questionText}</h3>
    {item.image && <QuestionImage key={item.image.id} image={item.image} />}
    <MatchAnswers review options={item.options} selected={item.myAnswerIndex} correct={item.correctIndex} opponentSelected={showOpponentAnswers ? item.opponentAnswerIndex : undefined} />
    {item.myAnswerIndex != null && item.myAnswerIndex >= 0 && item.myTimeMs != null &&
      <p className="duel-result-note">{t('matchUi.answeredIn', { seconds: (item.myTimeMs / 1000).toFixed(1) })}</p>}
    {item.explanation?.trim() && <details className="duel-explanation">
      <summary><span>{t('matchUi.explanation')}{hintRef && <span className="review-hint" aria-hidden="true" ref={hintRef} />}</span></summary>
      <p>{item.explanation}</p>
    </details>}
    {matchId && item.questionId && <button className="duel-text-button review-report" onClick={() => void useReportStore.getState().open({
      kind: 'question', matchId, questionId: item.questionId!, questionNumber: item.questionNumber, subject: item.questionText,
    })}><FlagIcon size={16} />{t('reports.reportQuestion')}</button>}
  </article>;
}
