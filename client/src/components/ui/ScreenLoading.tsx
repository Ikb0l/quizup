import { useTranslation } from 'react-i18next';
import { VectorMotion } from './VectorMotion';

/** Keep the same branded surface visible while a lazy screen is downloading. */
export function ScreenLoading({ label }: { label?: string }) {
  const { t } = useTranslation();

  return (
    <div className="app-startup" role="status" aria-live="polite" aria-busy="true">
      <span className="app-startup__mark" aria-hidden="true">bk.</span>
      <strong>Beneficial Knowledge</strong>
      <span className="app-startup__vector"><VectorMotion kind="loading" size={30} /></span>
      <p>{label || t('common.loading')}</p>
    </div>
  );
}
