import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAdminAuthStore } from '../stores/authStore';
import { telegram } from '../lib/telegram';
import { toastError } from '../lib/toast';

export default function LoginPage() {
  const navigate = useNavigate();
  const { authenticate, authenticateWithTelegram, loginWithToken, isAuthenticated, isLoading, error, clearError, isTelegramMiniApp } = useAdminAuthStore();
  const localAdminTelegramId = String(import.meta.env.VITE_LOCAL_ADMIN_TELEGRAM_ID || '').trim();
  const localAdminToken = String(import.meta.env.VITE_LOCAL_ADMIN_TOKEN || '').trim();
  const [initData, setInitData] = useState('');
  const [adminToken, setAdminToken] = useState(localAdminToken);
  const [showToken, setShowToken] = useState(false);
  const [adminTelegramId, setAdminTelegramId] = useState(localAdminTelegramId);
  const [loginMode, setLoginMode] = useState<'telegram' | 'token'>(telegram.isAvailable ? 'telegram' : 'token');

  // Redirect if already authenticated
  useEffect(() => {
    if (isAuthenticated) {
      navigate('/dashboard', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  // If running as Telegram Mini App and there's an error, show the error state
  if (isTelegramMiniApp || telegram.isAvailable) {
    if (isLoading) {
      return (
        <div className="admin-login-shell">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-400 mx-auto"></div>
            <p className="mt-4 text-slate-600">Signing in with Telegram…</p>
          </div>
        </div>
      );
    }

    if (error) {
      return (
        <div className="admin-login-shell">
          <div className="admin-login__card max-w-md w-full text-center">
            <h2 className="mb-3 text-xl font-bold text-slate-800">Admin sign-in interrupted</h2>
            <p data-feedback="notice" role="alert">{error}</p>
            <button type="button" className="mt-6 mr-3 rounded-lg bg-primary-600 px-6 py-2 text-white"
              onClick={() => void authenticateWithTelegram().catch(() => undefined)}>
              Try again
            </button>
            <button
              onClick={() => telegram.close()}
              className="mt-6 px-6 py-2 bg-slate-600 text-white rounded-lg hover:bg-slate-700"
            >
              Close
            </button>
          </div>
        </div>
      );
    }

    // Should redirect to dashboard if authenticated
    return (
      <div className="admin-login-shell">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-400 mx-auto"></div>
          <p className="mt-4 text-slate-600">Loading…</p>
        </div>
      </div>
    );
  }

  const handleTelegramLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    if (!initData.trim()) {
      return;
    }

    try {
      await authenticate(initData);
      navigate('/dashboard');
    } catch {
      // Error is handled by store
    }
  };

  const handleTokenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    const telegramId = Number(adminTelegramId);
    if (!Number.isSafeInteger(telegramId) || telegramId <= 0) {
      toastError('Enter a valid Telegram ID.');
      return;
    }
    if (!adminToken.trim()) {
      toastError('Enter your admin token.');
      return;
    }

    try {
      await loginWithToken(telegramId, adminToken.trim());
      navigate('/dashboard');
    } catch {
      // Error is handled by store
    }
  };

  return (
    <div className="admin-login-shell admin-login-shell--split">
      <aside className="admin-login-intro" aria-label="Beneficial Knowledge administration">
        <span className="admin-brand__mark" aria-hidden="true">bk<span>.</span></span>
        <div><p>Beneficial Knowledge</p><span>Administration</span></div>
        <div className="admin-login-intro__pattern" aria-hidden="true"><i /><i /><i /><i /></div>
        <p className="admin-login-intro__motto">Knowledge builds<br />brighter futures.</p>
      </aside>
      <main className="admin-login">
        <div className="admin-login__brand">
          <span className="admin-brand__mark" aria-hidden="true">bk<span>.</span></span>
          <span>Administration</span>
        </div>

        {/* Login card */}
        <div className="admin-login__card">
          <h1 className="text-2xl font-semibold text-slate-900">Welcome back</h1>
          <p className="mt-2 mb-6 text-sm text-slate-500">Sign in to your administration workspace.</p>

          <div className="admin-login__methods" role="group" aria-label="Sign-in method">
            <button
              aria-pressed={loginMode === 'telegram'} disabled={isLoading} onClick={() => { clearError(); setLoginMode('telegram'); }}
              className="admin-login__method"
            >
              Telegram
            </button>
            <button
              aria-pressed={loginMode === 'token'} disabled={isLoading} onClick={() => { clearError(); setLoginMode('token'); }}
              className="admin-login__method"
            >
              Admin token
            </button>
          </div>

          {/* Error message */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg" data-feedback="notice" role="alert">
              <p className="text-sm text-red-600">{error}</p>
            </div>
          )}

          {loginMode === 'telegram' && (
            <form onSubmit={handleTelegramLogin} className="space-y-4">
              <div>
                <label htmlFor="initData" className="block text-sm font-medium text-slate-700 mb-1">
                  Telegram sign-in data
                </label>
                <textarea
                  id="initData"
                  value={initData}
                  onChange={(e) => setInitData(e.target.value)}
                  placeholder="Paste your Telegram sign-in data"
                  rows={4}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                />
                <p className="mt-1 text-xs text-slate-500">
                  Use the sign-in data from your admin mini app in Telegram.
                </p>
              </div>

              <button
                type="submit"
                disabled={isLoading || !initData.trim()}
                className="w-full py-2.5 px-4 bg-primary-600 text-white font-medium rounded-lg hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {isLoading ? (
                  <span className="flex items-center justify-center">
                    <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    Signing in…
                  </span>
                ) : (
                  'Sign in with Telegram'
                )}
              </button>
            </form>
          )}

          {loginMode === 'token' && (
            <form onSubmit={handleTokenLogin} className="space-y-4">
              <div>
                <label htmlFor="adminTelegramId" className="block text-sm font-medium text-slate-700 mb-1">
                  Telegram ID
                </label>
                <input
                  type="number"
                  id="adminTelegramId"
                  value={adminTelegramId}
                  onChange={(e) => setAdminTelegramId(e.target.value)}
                  placeholder="Enter your Telegram ID"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                />
                {localAdminTelegramId && (
                  <p className="mt-1 text-xs text-slate-500">
                    Configured local admin ID: {localAdminTelegramId}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="adminToken" className="block text-sm font-medium text-slate-700 mb-1">
                  Admin token
                </label>
                <div className="admin-login__token">
                <input
                  type={showToken ? 'text' : 'password'}
                  autoComplete="off"
                  aria-describedby="admin-token-help"
                  id="adminToken"
                  value={adminToken}
                  onChange={(e) => setAdminToken(e.target.value)}
                  placeholder="Enter admin token"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                />
                <button type="button" className="admin-login__reveal" onClick={() => setShowToken(value => !value)} aria-label={showToken ? 'Hide admin token' : 'Show admin token'} aria-pressed={showToken}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{showToken && <path d="m4 3 16 18"/>}</svg>
                </button>
                </div>
                <p id="admin-token-help" className="mt-2 text-xs text-slate-500">
                  Use the access token provided by your administrator.
                </p>
              </div>

              <button
                type="submit"
                disabled={isLoading || !adminTelegramId.trim() || !adminToken.trim()}
                className="w-full py-2.5 px-4 bg-primary-600 text-white font-medium rounded-lg hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {isLoading ? (
                  <span className="flex items-center justify-center">
                    <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    Signing in…
                  </span>
                ) : (
                  'Sign in with token'
                )}
              </button>
            </form>
          )}
          <p className="admin-login__footnote">Authorized administrators only.</p>
        </div>
      </main>
    </div>
  );
}
