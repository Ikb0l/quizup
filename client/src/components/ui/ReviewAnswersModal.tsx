import { useReviewHint } from './ReviewHint';
import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { QuestionReviewItem } from '../../stores/gameStore';
import { useDialog } from '../../hooks/useDialog';
import { XIcon } from './Icons';
import { ReviewQuestion } from './ReviewQuestion';

interface ReviewAnswersModalProps { isOpen: boolean; onClose: () => void; questionHistory: QuestionReviewItem[]; matchId?: string | null; showOpponentAnswers?: boolean }
export function ReviewAnswersModal({ isOpen, onClose, questionHistory, matchId, showOpponentAnswers }: ReviewAnswersModalProps) {
  return isOpen ? <OpenReviewAnswersModal onClose={onClose} questionHistory={questionHistory} matchId={matchId} showOpponentAnswers={showOpponentAnswers} /> : null;
}
function OpenReviewAnswersModal({ onClose, questionHistory, matchId, showOpponentAnswers }: Omit<ReviewAnswersModalProps, 'isOpen'>) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [incorrectOnly, setIncorrectOnly] = useState(false);
  useDialog({ open: true, onClose, dialogRef, initialFocusRef: closeRef });
  const correct = questionHistory.filter(item => item.myCorrect).length;
  const questions = incorrectOnly ? questionHistory.filter(item => !item.myCorrect) : questionHistory;
  const hint = useReviewHint(questions, matchId);
  return createPortal(<div className="duel arena duel-dialog-backdrop duel-dialog-backdrop--review" onClick={onClose} role="presentation"><div className="duel-dialog duel-review" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={event => event.stopPropagation()}>
    <header className="duel-dialog__header"><div><span className="duel-eyebrow">{t('matchUi.keepDiscovering')}</span><h2 id={titleId}>{t('results.reviewAnswers')}</h2><p>{t('results.correctCountLabel', { correct, total: questionHistory.length })}</p></div><button ref={closeRef} className="duel-icon-button" onClick={onClose} aria-label={t('common.close')}><XIcon size={22} /></button></header>
    <div className="duel-dialog__body">
      {!!questionHistory.length && <label className="review-filter"><input type="checkbox" checked={incorrectOnly} onChange={event => setIncorrectOnly(event.target.checked)} />{t('history.incorrectOnly')}</label>}
      {!questions.length ? <p className="history-review__note">{t(incorrectOnly ? 'history.noIncorrect' : 'results.noQuestionsToReview')}</p>
        : questions.map(item => <ReviewQuestion item={item} hintRef={hint(item)} matchId={matchId} showOpponentAnswers={showOpponentAnswers} key={item.questionNumber} />)}
    </div>
    <footer className="duel-dialog__footer"><button className="duel-button duel-button--wide" onClick={onClose}>{t('matchUi.backToResults')}</button></footer>
  </div></div>, document.body);
}
export default ReviewAnswersModal;
