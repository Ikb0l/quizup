import { useEffect, useState } from 'react';
import { useSettingsStore } from '../stores/settingsStore';

/** Decorative motion follows both preferences and the tab's actual visibility. */
export function useMotionEnabled() {
  const appReduced = useSettingsStore(state => state.settings.reducedMotion);
  const [environmentAllowsMotion, setEnvironmentAllowsMotion] = useState(
    () => !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setEnvironmentAllowsMotion(!document.hidden && !preference.matches);
    preference.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      preference.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return !appReduced && environmentAllowsMotion;
}
