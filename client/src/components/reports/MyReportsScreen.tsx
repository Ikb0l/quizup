import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReportStore, type PlayerReport, type ReportStatus } from '../../stores/reportStore';
import { useScreenScroll } from '../../hooks/useScreenScroll';
import { DiscoveryHeader } from '../discovery/DiscoveryUI';
import { BookIcon, ChevronRightIcon, FlagIcon, MessageIcon, RefreshIcon, ShieldIcon } from '../ui/Icons';
import { SocialDialog } from '../social/SocialUI';
import { ReportReceipt } from './ReportReceipt';

export default function MyReportsScreen({ onBack }: { onBack: () => void }) {
  const ownerId = useReportStore(state => state.ownerId);
  return <MyReportsView key={ownerId} onBack={onBack} />;
}

function MyReportsView({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const state = useReportStore();
  const [selected, setSelected] = useState<PlayerReport | null>(null);
  const { fetchReports, ownerId } = state;
  const scrollRef = useScreenScroll('reports');
  useEffect(() => { void fetchReports(); }, [fetchReports, ownerId]);
  const locale = i18n.language.startsWith('uz') ? 'uz' : 'en';
  const date = (value: string) => new Date(value).toLocaleDateString(locale, { day: 'numeric', month: locale === 'uz' ? '2-digit' : 'short' });
  const current = selected && (state.reports.find(report => report.id === selected.id) || selected);
  return <main ref={scrollRef} className="discovery arena reference-paper social-page reports-page content-scrollable" id="reports-screen">
    <div className="discovery-wrap social-wrap">
      <DiscoveryHeader title={t('reports.myReports')} onBack={onBack}>
        <button className="discovery-icon-button" disabled={state.loading || state.loadingMore} onClick={() => void state.fetchReports()} aria-label={t('reports.refresh')}><RefreshIcon size={20} /></button>
      </DiscoveryHeader>
      <div className="reports-intro"><span><ShieldIcon size={24} /></span><p>{t('reports.trackingHint')}</p></div>
      <div className="reports-filters" role="group" aria-label={t('reports.status')}>
        {(['', 'pending', 'reviewing', 'resolved', 'dismissed'] as const).map(status => <button key={status} aria-pressed={state.statusFilter === status}
          onClick={() => void state.setStatusFilter(status as ReportStatus | '')}>{t(status ? 'reports.statuses.' + status : 'reports.allStatuses')}</button>)}
      </div>
      {state.loading ? <p className="reports-empty" role="status">{t('common.loading')}</p> : <>
        {state.reports.length > 0 && <p className="reports-count">{t('reports.showing', { shown: state.reports.length, total: state.total })}</p>}
        <ul className="reports-list">{state.reports.map(report => <li key={report.id}>
          <button className="report-case" onClick={() => setSelected(report)} aria-label={t('reports.openCase', { subject: report.subject })}>
            <span className="report-case__icon">{report.messageId ? <MessageIcon size={21} /> : report.kind === 'question' ? <BookIcon size={21} /> : <FlagIcon size={21} />}</span>
            <span className="report-case__body"><span className="report-case__meta">{t(report.messageId ? 'chat.message' : 'reports.kinds.' + report.kind)} · {date(report.createdAt)}</span>
              <strong>{report.subject}</strong><span className="report-case__reason">{report.reasonLabels[locale]}</span>
              <span className={'report-status report-status--' + report.status}>{t('reports.statuses.' + report.status)}</span>
            </span><ChevronRightIcon size={18} />
          </button>
        </li>)}</ul>
        {!state.reports.length && !state.listError && <div className="reports-empty"><ShieldIcon size={36} /><h2>{t(state.statusFilter ? 'reports.noMatching' : 'reports.emptyTitle')}</h2>
          <p>{t(state.statusFilter ? 'reports.tryStatus' : 'reports.emptyHint')}</p></div>}
      </>}
      {state.listError && <div className="duel-notice" role="alert">{t('reports.listFailed')}
        <button className="duel-text-button" onClick={() => void state.fetchReports(state.listError === 'more')}>{t('common.retry')}</button></div>}
      {state.nextCursor && !state.listError && <button className="duel-text-button history-more" disabled={state.loadingMore} onClick={() => void state.fetchReports(true)}>
        {t(state.loadingMore ? 'common.loading' : 'reports.loadMore')}
      </button>}
    </div>
    {current && <SocialDialog title={t('reports.reportDetails')} onClose={() => setSelected(null)}
      footer={<button className="duel-button duel-button--wide" onClick={() => setSelected(null)}>{t('reports.done')}</button>}>
      <ReportReceipt report={current} detailed />
    </SocialDialog>}
  </main>;
}
