import { useSyncExternalStore } from 'react';
import { useSettingsStore } from '../stores/settingsStore';

const listeners = new Set<() => void>();
let preference: MediaQueryList | undefined;
const query = () => preference ||= window.matchMedia('(prefers-reduced-motion: reduce)');
const changed = () => listeners.forEach(listener => listener());
function subscribe(listener: () => void) {
  if (!listeners.size) {
    query().addEventListener('change', changed);
    document.addEventListener('visibilitychange', changed);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      query().removeEventListener('change', changed);
      document.removeEventListener('visibilitychange', changed);
    }
  };
}
const snapshot = () => !document.hidden && !query().matches;

/** Decorative motion follows both preferences and the tab's actual visibility. */
export function useMotionEnabled() {
  const appReduced = useSettingsStore(state => state.settings.reducedMotion);
  const environmentAllowsMotion = useSyncExternalStore(subscribe, snapshot, () => false);
  return !appReduced && environmentAllowsMotion;
}
