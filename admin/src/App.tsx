import { lazy, useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { getAdminRouteMatch } from './lib/adminRoutes';
import { hasCapability } from './lib/permissions';
import { useAdminAuthStore } from './stores/authStore';
import { ToastContainer } from './components/ToastContainer';
import { loadTelegramMiniAppScript } from './lib/telegramLoader';

// Pages
const QuestionDraftsPage = lazy(() => import('./pages/QuestionDraftsPage'));
const TournamentSetupPage = lazy(() => import('./pages/TournamentSetupPage'));
import LoginPage from './pages/LoginPage';
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const JobsPage = lazy(() => import('./pages/JobsPage'));
const QuestionImportsPage = lazy(() => import('./pages/QuestionImportsPage'));
const QuestionsPage = lazy(() => import('./pages/QuestionsPage'));
const QuestionEditPage = lazy(() => import('./pages/QuestionEditPage'));
const UsersPage = lazy(() => import('./pages/UsersPage'));
const UserDetailPage = lazy(() => import('./pages/UserDetailPage'));
const MatchesPage = lazy(() => import('./pages/MatchesPage'));
const MatchDetailPage = lazy(() => import('./pages/MatchDetailPage'));
const CategoryDetailPage = lazy(() => import('./pages/CategoryDetailPage'));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage'));
const BansPage = lazy(() => import('./pages/BansPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const FairPlayPage = lazy(() => import('./pages/FairPlayPage'));
const FairPlayDetailPage = lazy(() => import('./pages/FairPlayDetailPage'));
const ReportDetailPage = lazy(() => import('./pages/ReportDetailPage'));
const ReportReasonsPage = lazy(() => import('./pages/ReportReasonsPage'));
const TournamentsPage = lazy(() => import('./pages/TournamentsPage'));
const TournamentDetailPage = lazy(() => import('./pages/TournamentDetailPage'));
const SeasonsPage = lazy(() => import('./pages/SeasonsPage'));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'));
const RankTiersPage = lazy(() => import('./pages/RankTiersPage'));
const HomeControlPage = lazy(() => import('./pages/HomeControlPage'));
const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage'));
const AuditLogPage = lazy(() => import('./pages/AuditLogPage'));
const GameSettingsPage = lazy(() => import('./pages/GameSettingsPage'));
const ReferralCodesPage = lazy(() => import('./pages/ReferralCodesPage'));
const AiQuestionGenerationPage = lazy(() => import('./pages/AiQuestionGenerationPage'));

const CommunityPage = lazy(() => import('./pages/CommunityPage'));

const ProgressionPage = lazy(() => import('./pages/ProgressionPage'));

// Layout
import AdminLayout from './components/layout/AdminLayout';

// Types
type AdminLevel = 'admin' | 'super_admin';

// Protected route wrapper with optional RBAC
interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredLevel?: AdminLevel;
}

function ProtectedRoute({ children, requiredLevel }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, admin } = useAdminAuthStore();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto"></div>
          <p className="mt-4 text-slate-600">Loading…</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  const matchedRoute = getAdminRouteMatch(location.pathname);
  const routeRequires = matchedRoute?.requiredCapabilities || [];
  const lacksCapability = routeRequires.some((capability) => !hasCapability(admin?.capabilities, capability));

  if (lacksCapability || (requiredLevel === 'super_admin' && admin?.adminLevel !== 'super_admin')) {
    return (
      <main className="admin-recovery" aria-labelledby="restricted-title">
        <div>
          <h1 id="restricted-title">Access restricted</h1>
          <p data-feedback="warning" role="alert">
            {lacksCapability
              ? `Your role doesn’t have access to ${matchedRoute?.label || 'this page'}.`
              : 'This page requires super admin access.'} Contact a super admin to request access.
          </p>
          <div className="admin-recovery__actions">
            <button type="button" onClick={() => window.history.back()}>Go back</button>
          </div>
        </div>
      </main>
    );
  }
  return <>{children}</>;
}

function App() {
  const checkSession = useAdminAuthStore(state => state.checkSession);
  const didInitSessionCheck = useRef(false);

  useEffect(() => {
    if (didInitSessionCheck.current) return;
    didInitSessionCheck.current = true;

    // Check for existing session on app load
    void loadTelegramMiniAppScript().finally(() => checkSession());
  }, [checkSession]);

  return (
    <BrowserRouter>
      <Routes>
        {/* Public route */}
        <Route path="/login" element={<LoginPage />} />

        {/* Protected routes with admin layout */}
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <AdminLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="jobs" element={<JobsPage />} />
          <Route path="questions" element={<QuestionsPage />} />
          <Route path="questions/drafts" element={<QuestionDraftsPage />} />
          <Route path="questions/import" element={<QuestionImportsPage />} />
          <Route path="questions/new" element={<QuestionEditPage />} />
          <Route path="questions/:id" element={<QuestionEditPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="users/:id" element={<UserDetailPage />} />
          <Route path="matches" element={<MatchesPage />} />
          <Route path="matches/:id" element={<MatchDetailPage />} />
          <Route path="categories/new" element={<CategoryDetailPage />} />
          <Route path="categories/:id" element={<CategoryDetailPage />} />
          <Route path="categories" element={<CategoriesPage />} />
          <Route path="bans" element={<BansPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="fair-play" element={<FairPlayPage />} />
          <Route path="fair-play/:id" element={<FairPlayDetailPage />} />
          <Route path="reports/reasons" element={<ReportReasonsPage />} />
          <Route path="reports/:id" element={<ReportDetailPage />} />
          <Route path="tournaments" element={<TournamentsPage />} />
          <Route path="tournaments/new" element={<TournamentSetupPage />} />
          <Route path="tournaments/:id" element={<TournamentDetailPage />} />
          <Route path="seasons" element={<SeasonsPage />} />
          <Route path="community" element={<CommunityPage />} />
          <Route path="community/:targetType/:targetId" element={<CommunityPage />} />
          <Route path="progression" element={<ProgressionPage />} />
          <Route path="analytics" element={<AnalyticsPage />} />
          <Route path="rank-tiers" element={<RankTiersPage />} />
          <Route path="home-control" element={<HomeControlPage />} />
          <Route path="announcements" element={<AnnouncementsPage />} />
          <Route path="audit-log" element={<AuditLogPage />} />
          <Route path="game-settings" element={<GameSettingsPage />} />
          <Route path="referral-codes" element={<ReferralCodesPage />} />
          <Route path="ai-questions" element={<AiQuestionGenerationPage />} />
        </Route>

        {/* Catch all */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
      <ToastContainer />
    </BrowserRouter>
  );
}

export default App;
