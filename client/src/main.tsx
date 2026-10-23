import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ensureLanguage } from './lib/i18n'
import './index.css';
import './styles/startup.css';
const isAdminPreview = window.location.pathname === '/admin-preview';
import { Startup } from './components/Startup';


// Keep configured error reporting ready before the application renders.
const reportingReady = !isAdminPreview && import.meta.env.VITE_SENTRY_DSN
  ? import('./lib/analytics/sentry').then(module => module.initSentry()).catch(() => {})
  : Promise.resolve();

// Apply persisted accessibility preferences before the first lazy fallback paints.
try {
  const settings = JSON.parse(localStorage.getItem('beneficial-knowledge-settings') || '{}').state?.settings;
  document.documentElement.classList.toggle('reduced-motion', settings?.reducedMotion === true);
  document.documentElement.classList.toggle('high-contrast', settings?.highContrast === true);
} catch { /* Storage can be unavailable; OS motion preferences still apply. */ }
const syncVisibility = () => document.documentElement.classList.toggle('motion-paused', document.hidden);
syncVisibility();
document.addEventListener('visibilitychange', syncVisibility);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found. Please check your index.html.');
}

async function loadEntry() {
  const [module] = await Promise.all([
    isAdminPreview ? import('./components/game/AdminQuestionPreview') : import('./App.tsx'),
    ensureLanguage(), reportingReady,
  ]);
  return module;
}
createRoot(rootElement).render(<StrictMode><Startup load={loadEntry} /></StrictMode>);
