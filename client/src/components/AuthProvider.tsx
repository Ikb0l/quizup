import { playerErrorText } from '../lib/player-feedback';
// AuthProvider component - Handles authentication flow
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuthStore } from '../stores/authStore';
import { telegram } from '../shared/lib/telegram';
import { nakama } from '../shared/lib/nakama';
import { LoginPage } from '../pages/LoginPage';
import { useTranslation } from 'react-i18next';
import { AuthFrame } from './auth/AuthFrame';
import { authErrorKey, loadTelegramMiniAppScript } from '../lib/auth-entry';

interface AuthProviderProps {
  children: ReactNode;
}

const BRIDGE_QUERY_KEYS = [
  'bridgeUserId',
  'quizzyUserId',
  'bridgeDisplayName',
  'displayName',
  'email',
  'bridgeToken',
  'source',
];

function getBridgeParamsFromUrl(): { bridgeUserId: string | null; displayName: string | null; bridgeToken: string | null } {
  const params = new URLSearchParams(window.location.search);
  return {
    bridgeUserId: params.get('bridgeUserId') || params.get('quizzyUserId'),
    bridgeToken: params.get('bridgeToken'),
    displayName: params.get('bridgeDisplayName') || params.get('displayName') || params.get('email'),
  };
}

function clearBridgeParamsFromUrl(): void {
  const url = new URL(window.location.href);
  BRIDGE_QUERY_KEYS.forEach((key) => url.searchParams.delete(key));
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
}

export function AuthProvider({ children }: AuthProviderProps) {
  const {
    isAuthenticated,
    isLoading,
    error,
    showLoginPage,
    authenticate,
    clearError,
    checkStoredSession,
    setShowLoginPage,
    bridgeLogin,
  } = useAuthStore();

  const [initialized, setInitialized] = useState(false);

  const [startupError, setStartupError] = useState<string | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const initialization = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let active = true;
    // Share the bootstrap across React StrictMode's effect replay.
    if (!initialization.current) {
      initialization.current = (async () => {
        await loadTelegramMiniAppScript();
        if (telegram.isAvailable && telegram.initData) {
          if (!useAuthStore.getState().isAuthenticated || !nakama.isAuthenticated()) {
            telegram.expand();
            await authenticate();
          }
          return;
        }
        const { bridgeUserId, displayName, bridgeToken } = getBridgeParamsFromUrl();
        if (bridgeUserId) {
          clearBridgeParamsFromUrl();
          try {
            await bridgeLogin(bridgeUserId, displayName || undefined, bridgeToken || undefined);
            return;
          } catch {
            // Standard sign-in remains available when the handoff is invalid.
          }
        }
        if (!await checkStoredSession()) setShowLoginPage(true);
      })().catch(failure => {
        useAuthStore.setState({ isLoading: false });
        setStartupError(failure instanceof Error ? failure.message : 'Connection failed');
      });
    }
    void initialization.current.then(() => { if (active) setInitialized(true); });
    return () => { active = false; };
  }, [authenticate, checkStoredSession, setShowLoginPage, bridgeLogin, startupAttempt]);

  if (!initialized) return <LoadingScreen />;
  if (startupError) return <ErrorScreen error={startupError} onRetry={() => {
    initialization.current = null;
    setStartupError(null);
    clearError();
    setInitialized(false);
    setStartupAttempt(attempt => attempt + 1);
  }} />;

  // Show login page for web users without session
  if (showLoginPage && !isAuthenticated) {
    return <LoginPage />;
  }

  if (isLoading) return <LoadingScreen />;

  // Error state (for Telegram auth errors)
  if (error && !showLoginPage) {
    const isTelegram = telegram.isAvailable && telegram.initData;
    if (isTelegram) {
      return <ErrorScreen error={error} onRetry={() => { clearError(); authenticate(); }} />;
    }
    // For web, show login page with error
    return <LoginPage />;
  }

  if (!isAuthenticated) {
    return telegram.initData ? <SignedOutScreen onSignIn={authenticate} /> : <LoginPage />;
  }

  return <>{children}</>;
}

function LoadingScreen() {
  const { t } = useTranslation();
  return (
    <AuthFrame>
      <section className="auth-recovery" role="status" aria-live="polite">
        <div className="auth-loader" aria-hidden="true"><span /><span /><span /></div>
        <h1>{t('auth.starting')}</h1>
        <p>{t('auth.restoring')}</p>
      </section>
    </AuthFrame>
  );
}

function SignedOutScreen({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation();
  return (
    <AuthFrame>
      <section className="auth-recovery">
        <h1>{t('auth.signedOut')}</h1>
        <button type="button" onClick={onSignIn} className="auth-submit">{t('auth.telegramLogin')}</button>
        <button type="button" onClick={() => telegram.close()} className="auth-telegram__link">{t('auth.close')}</button>
      </section>
    </AuthFrame>
  );
}

interface ErrorScreenProps {
  error: string;
  onRetry: () => void;
}

function ErrorScreen({ error, onRetry }: ErrorScreenProps) {
  const { t } = useTranslation();
  return (
    <AuthFrame>
      <section className="auth-recovery" role="alert">
        <span className="auth-recovery__error" aria-hidden="true">!</span>
        <h1>{t('auth.connectionTitle')}</h1>
        <p>{authErrorKey(error) === 'feedback.rateLimited' ? playerErrorText(t, error, 'load') : t(authErrorKey(error, 'auth.errors.startup'))}</p>
        <button type="button" onClick={onRetry} className="auth-submit">{t('auth.retry')}</button>
      </section>
    </AuthFrame>
  );
}

export default AuthProvider;
