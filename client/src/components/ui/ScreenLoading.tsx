import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';

/** Keep the same branded surface visible while a lazy screen is downloading. */
export function ScreenLoading({ label }: { label?: string }) {
  const { t } = useTranslation();
  const motionEnabled = useMotionEnabled();

  return (
    <div className="app-startup" role="status" aria-live="polite" aria-busy="true">
      <span className="app-startup__mark" aria-hidden="true">bk.</span>
      <strong>Beneficial Knowledge</strong>
      <span
        className="app-startup__spinner"
        aria-hidden="true"
        style={{ animationPlayState: motionEnabled ? 'running' : 'paused' }}
      />
      <p>{label || t('common.loading')}</p>
    </div>
  );
}
