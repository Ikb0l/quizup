import { useReviewHint } from '../ui/ReviewHint';
import { ProgressionReceiptCard } from '../progression/ProgressionReceipt';
import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../../hooks/useDialog';
import { useMatchHistoryStore } from '../../stores/matchHistoryStore';
import { XIcon } from '../ui/Icons';
import { ReviewQuestion } from '../ui/ReviewQuestion';
import { useReportStore } from '../../stores/reportStore';

export function HistoryReviewModal({ topicName, onOpenPlayer }: { topicName: string; onOpenPlayer: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const state = useMatchHistoryStore();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const match = state.selected;
  const hint = useReviewHint(state.questions, match?.matchId);
  useDialog({ open: !!match || !!state.openingMatchId, onClose: state.closeReview, dialogRef, initialFocusRef: closeRef });
  if (!match) return state.openingMatchId ? createPortal(
    <div className="duel arena reference-paper duel-dialog-backdrop history-review-backdrop" onClick={state.closeReview} role="presentation">
      <div className="duel-dialog history-review" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={event => event.stopPropagation()}>
        <header className="duel-dialog__header"><h2 id={titleId}>{t('social.matchSummary')}</h2>
          <button ref={closeRef} className="duel-icon-button" onClick={state.closeReview} aria-label={t('common.close')}><XIcon size={22} /></button></header>
        <div className="duel-dialog__body">{state.reviewError ? <div className="duel-notice" data-feedback="notice" role="alert">{t('history.reviewError')}
          <button className="duel-text-button" onClick={() => void state.fetchReview()}>{t('common.retry')}</button>
        </div> : <p role="status">{t('social.loading')}</p>}</div>
      </div>
    </div>, document.body) : null;
  const date = match.timestamp > 0 ? new Date(match.timestamp).toLocaleString(i18n.language,
    { year: 'numeric', month: i18n.language.startsWith('uz') ? '2-digit' : 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  const canOpenPlayer = match.mode !== 'practice' && !match.isBotMatch
    && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(match.opponentId);
  return createPortal(<div className="duel arena reference-paper duel-dialog-backdrop history-review-backdrop" onClick={state.closeReview} role="presentation">
    <div className="duel-dialog history-review" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <header className="duel-dialog__header"><div>
        <h2 id={titleId}>{t(match.reviewAvailable ? 'history.savedReview' : 'social.matchSummary')}</h2>
        <p>{topicName} · {t('history.modes.' + match.mode)}</p>
      </div><button ref={closeRef} className="duel-icon-button" onClick={state.closeReview} aria-label={t('common.close')}><XIcon size={22} /></button></header>
      <div className="duel-dialog__body">
        <section className={'history-review__summary history-match--' + match.result} aria-label={t('social.matchSummary')}>
          <div className="history-review__result"><span className="history-match__outcome">{t('history.outcomes.' + match.result)}</span>
            <strong>{match.mode === 'practice' ? match.playerScore : match.playerScore + ' : ' + match.opponentScore}</strong>
          </div>
          {match.mode !== 'practice' && (canOpenPlayer ? <button className="duel-text-button" onClick={() => { state.closeReview(); onOpenPlayer(match.opponentId); }}>
            {t('history.against', { name: match.opponentName })} <span aria-hidden="true">↗</span>
          </button> : <p>{t('history.against', { name: match.opponentName })}</p>)}
          <p>{date}{match.mode === 'ranked' && ' · ' + (match.ratingPending ? t('progression.ratingPending') : (match.mmrChange >= 0 ? '+' : '') + match.mmrChange + ' MMR')}</p>
          {canOpenPlayer && <button className="duel-text-button review-report" onClick={() => void useReportStore.getState().open({ kind: 'player', targetUserId: match.opponentId, matchId: match.matchId, subject: match.opponentName })}>{t('reports.reportPlayer')}</button>}
          {match.reviewAvailable && !state.reviewLoading && state.reviewError !== 'initial' && <p>{t('history.reviewCount', { correct: match.correctAnswers, count: state.reviewRevealedTotal })}</p>}
          {!match.reviewAvailable && <p>{t('social.correctSummary', { correct: match.correctAnswers, total: match.totalQuestions })}</p>}
        </section>
        <ProgressionReceiptCard matchId={match.matchId} timestamp={match.timestamp} deferCelebration />
        {match.reviewAvailable && <label className="review-filter"><input type="checkbox" checked={state.incorrectOnly} onChange={event => void state.setIncorrectOnly(event.target.checked)} />{t('history.incorrectOnly')}</label>}
        {!match.reviewAvailable ? <p className="history-review__note">{t('history.legacyNotice')}</p>
          : state.reviewLoading ? <p className="history-review__note" role="status">{t('social.loading')}</p>
          : <>
            {state.questions.map((item) => <ReviewQuestion key={item.questionNumber} hintRef={hint(item)} item={item} matchId={match.matchId} />)}
            {!state.reviewTotal && !state.reviewError && <p className="history-review__note">{t(state.incorrectOnly && state.reviewRevealedTotal > 0 ? 'history.noIncorrect' : 'history.noRevealedQuestions')}</p>}
            {state.reviewError && <div className="duel-notice" data-feedback="notice" role="alert">{t('history.reviewError')}
              <button className="duel-text-button" onClick={() => void state.fetchReview(state.reviewError === 'more')}>{t('common.retry')}</button>
            </div>}
            {state.nextOffset != null && !state.reviewError && <button className="duel-text-button history-more" disabled={state.reviewLoadingMore} onClick={() => void state.fetchReview(true)}>
              {t(state.reviewLoadingMore ? 'social.loading' : 'history.moreQuestions', { shown: state.questions.length, total: state.reviewTotal })}
            </button>}
          </>}
      </div>
      <footer className="duel-dialog__footer"><button className="duel-button duel-button--wide" onClick={state.closeReview}>{t('history.backToHistory')}</button></footer>
    </div>
  </div>, document.body);
}
