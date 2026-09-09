import { useTranslation } from 'react-i18next';
import type { PlayerReport } from '../../stores/reportStore';

export function ReportReceipt({ report, detailed = false }: { report: PlayerReport; detailed?: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('uz') ? 'uz' : 'en';
  const date = new Date(report.createdAt).toLocaleDateString(locale, { year: 'numeric', month: locale === 'uz' ? '2-digit' : 'short', day: 'numeric' });
  return <article className="report-receipt">
    <div className="report-receipt__meta"><span>{t(report.messageId ? 'chat.message' : 'reports.kinds.' + report.kind)} · {date}</span>
      <strong className={'report-status report-status--' + report.status}>{t('reports.statuses.' + report.status)}</strong></div>
    <h3>{report.subject}</h3>
    <p className="report-receipt__reason">{report.reasonLabels[locale]}</p>
    {report.note && <p className="report-receipt__note">{report.note}</p>}
    <p className="report-receipt__outcome">{t(report.outcome ? 'reports.outcomes.' + report.outcome : 'reports.progress.' + report.status)}</p>
    {detailed && <ol className="report-timeline" aria-label={t('reports.caseUpdates')}>
      <li><strong>{t('reports.receivedUpdate')}</strong><time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString(locale)}</time></li>
      {report.updatedAt !== report.createdAt && <li><strong>{t('reports.statuses.' + report.status)}</strong><time dateTime={report.updatedAt}>{new Date(report.updatedAt).toLocaleString(locale)}</time></li>}
    </ol>}
    <small>{t('reports.receiptNumber', { id: report.id.slice(0, 8) })}</small>
  </article>;
}
