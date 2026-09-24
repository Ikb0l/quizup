import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './lib/i18n' // Initialize i18n before app renders
import './index.css';
import './styles/discovery-fonts.css';
import './styles/discovery.css'
import './styles/quiz-fonts.css';
import './styles/arena-theme.css';
import './styles/match.css';
import './styles/match-entry.css';
import './styles/match-play.css';
import './styles/match-motion.css';
import './styles/match-experience.css';
import './styles/expressive-fonts.css';
import './styles/match-live.css';
import './styles/topic-presentation.css';
import './styles/social.css';
import './styles/competition.css';
import './styles/discovery-presentation.css';
import './styles/activity.css';
import './styles/auth.css';
import './styles/history.css';
import './styles/reports.css';
import './styles/player-follows.css';
import './styles/chat.css';
import './styles/reference-fonts.css';
import './styles/product-system.css';
import './styles/product-motion.css';
import './styles/product-clarity.css';
import './styles/client-mobile.css';
import './styles/progression.css';
import { lazy, Suspense } from 'react'
const App = lazy(() => import('./App.tsx'));
const AdminQuestionPreview = lazy(() => import('./components/game/AdminQuestionPreview'));
const isAdminPreview = window.location.pathname === '/admin-preview';
import { ErrorBoundary } from './components/ErrorBoundary'
import { ScreenLoading } from './components/ui/ScreenLoading';
import { initSentry } from './lib/analytics/sentry'

// Initialize Sentry error tracking before app renders
if (!isAdminPreview) initSentry();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found. Please check your index.html.');
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={<ScreenLoading />}>{isAdminPreview ? <AdminQuestionPreview /> : <App />}</Suspense>
    </ErrorBoundary>
  </StrictMode>,
)
