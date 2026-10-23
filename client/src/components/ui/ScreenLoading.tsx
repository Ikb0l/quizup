import { useTranslation } from 'react-i18next';

/** Keep the same branded surface visible while a lazy screen is downloading. */
export function ScreenLoading({ label }: { label?: string }) {
  const { t } = useTranslation('bootstrap', { useSuspense: false });

  return (
    <div className="app-startup" role="status" aria-live="polite" aria-busy="true">
      <span className="app-startup__mark" aria-hidden="true">bk.</span>
      <strong>Beneficial Knowledge</strong>
      <span className="app-startup__vector"><svg className="app-startup__book" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 6C9 3 5 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2Zm0 0v15" /><path className="app-startup__page" d="M12 6c3-3 7-3 10-2v15c-3-1-7-1-10 2Z" fill="currentColor" stroke="none" /></svg></span>
      <p>{label || t('common.loading')}</p>
    </div>
  );
}
