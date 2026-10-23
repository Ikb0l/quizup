import { lazy, Suspense, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AuthProvider } from './components/AuthProvider';
import { ScreenLoading } from './components/ui/ScreenLoading';
import { useViewportMetrics } from './hooks/useViewportMetrics';
import { useSettingsStore } from './stores/settingsStore';

function App() {
  const [AppShell] = useState(() => lazy(() => import('./AppContent')));
  const settings = useSettingsStore(useShallow(state => ({
    reducedMotion: state.settings.reducedMotion, highContrast: state.settings.highContrast,
  })));
  useViewportMetrics();

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.toggle('reduced-motion', settings.reducedMotion);
    root.classList.toggle('high-contrast', settings.highContrast);
  }, [settings.reducedMotion, settings.highContrast]);

  useEffect(() => {
    const update = () => document.documentElement.classList.toggle('motion-paused', document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  return (
    <AuthProvider>
      <Suspense fallback={<ScreenLoading />}><AppShell /></Suspense>
    </AuthProvider>
  );
}

export default App;

