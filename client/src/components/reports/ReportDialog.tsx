import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../../hooks/useDialog';
import { useReportStore } from '../../stores/reportStore';
import { CheckIcon, XIcon } from '../ui/Icons';
import { ReportReceipt } from './ReportReceipt';

export function ReportDialog({ onOpenReports }: { onOpenReports: () => void }) {
  const { t, i18n } = useTranslation();
  const state = useReportStore();
  const titleId = useId(), formId = useId(), noteId = useId();
  const dialogRef = useRef<HTMLDivElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  const close = () => { if (!state.sending) state.close(); };
  useDialog({ open: !!state.target, onClose: close, dialogRef, initialFocusRef: closeRef });
  const target = state.target;
  if (!target) return null;
  const title = state.receipt ? t(state.receipt.duplicate ? 'reports.alreadySent' : 'reports.sent')
    : t(target.kind === 'community_post' || target.kind === 'community_comment' ? 'community.report' : target.kind === 'question' ? 'reports.reportQuestion' : target.kind === 'player' && target.messageId ? 'chat.reportMessage' : 'reports.reportPlayer');
  return createPortal(<div className="duel arena reference-paper duel-dialog-backdrop report-backdrop" role="presentation" onClick={close}>
    <div className="duel-dialog report-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={event => event.stopPropagation()}>
      <header className="duel-dialog__header"><h2 id={titleId}>{title}</h2>
        <button ref={closeRef} className="duel-icon-button" onClick={close} disabled={state.sending} aria-label={t('common.close')}><XIcon size={22} /></button></header>
      <div className="duel-dialog__body">
        {state.receipt ? <div aria-live="polite">
          <span className="report-success-icon" aria-hidden="true"><CheckIcon size={28} /></span>
          <p className="report-dialog__hint">{t(state.receipt.duplicate ? 'reports.duplicateHint' : 'reports.sentHint')}</p>
          <ReportReceipt report={state.receipt.report} />
        </div> : <form id={formId} className="report-form" onSubmit={event => { event.preventDefault(); void state.submit(); }}>
          <div className="report-form__subject">
            <small>{target.kind === 'question' ? t('results.questionNumber', { number: target.questionNumber }) : t(target.kind === 'player' && target.messageId ? 'chat.message' : 'reports.kinds.' + target.kind)}</small>
            <p>{target.subject}</p>
          </div>
          {state.reasonsLoading ? <p role="status">{t('common.loading')}</p>
            : state.reasonsError ? <div className="duel-notice" data-feedback="notice" role="alert">{t('reports.reasonsFailed')}
              <button type="button" className="duel-text-button" onClick={() => void state.loadReasons()}>{t('common.retry')}</button></div>
            : !state.reasons.length ? <p className="duel-notice" role="status">{t('reports.noReasons')}</p>
            : <fieldset className="report-form__reasons" disabled={state.sending || !!state.pendingCommunityIntent}>
              <legend>{t('reports.reason')}</legend>
              {state.reasons.map(reason => <label key={reason.code}>
                <input type="radio" name="report-reason" value={reason.code} checked={state.reasonCode === reason.code} onChange={() => state.edit({ reasonCode: reason.code })} />
                <span>{i18n.language.startsWith('uz') ? reason.labelUz : reason.labelEn}</span>
              </label>)}
            </fieldset>}
          <label className="report-form__note" htmlFor={noteId}><span>{t('reports.note')}</span>
            <textarea id={noteId} rows={4} maxLength={1000} disabled={state.sending || !!state.pendingCommunityIntent} value={state.note} aria-describedby={noteId + '-count'} onChange={event => state.edit({ note: event.target.value })} />
            <small id={noteId + '-count'}>{state.note.length}/1000</small>
          </label>
          {state.pendingCommunityIntent && <p className="report-dialog__hint" role="status">{t('reports.pendingConfirmation', 'Your earlier report may have been sent. Retry the same details to confirm it before editing.')}</p>}
          {state.sendError && <div className="duel-notice" data-feedback="notice" role="alert">{state.sendError === 'requestConflict'
            ? t('reports.errors.requestConflict', 'The earlier report could not be reconciled. Please check My Reports before trying again.')
            : t('reports.errors.' + state.sendError)}
            {state.sendError === 'reasonUnavailable' && <button type="button" className="duel-text-button" onClick={() => void state.loadReasons()}>{t('reports.refreshReasons')}</button>}
            {state.sendError === 'requestConflict' && <button type="button" className="duel-text-button" onClick={() => { state.close(); onOpenReports(); }}>{t('reports.myReports')}</button>}
          </div>}
          <p className="report-dialog__hint">{t('reports.privateHint')}</p>
        </form>}
      </div>
      <footer className="duel-dialog__footer">
        {state.receipt ? <div className="report-dialog__actions">
          <button className="duel-button duel-button--secondary" onClick={() => { state.close(); onOpenReports(); }}>{t('reports.myReports')}</button>
          <button className="duel-button" onClick={close}>{t('reports.done')}</button>
        </div> : <button className="duel-button duel-button--wide" type="submit" form={formId}
          disabled={state.sending || (!state.pendingCommunityIntent && (state.reasonsLoading || state.reasonsError || !state.reasonCode || !state.reasons.length))}>
          {t(state.sending ? 'reports.sending' : 'reports.submit')}
        </button>}
      </footer>
    </div>
  </div>, document.body);
}
