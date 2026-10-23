import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onRetry?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * Error boundary component that catches JavaScript errors anywhere in the
 * child component tree and displays a fallback UI instead of crashing.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // Log error to console in development
    if (import.meta.env.DEV) {
      console.error('Error caught by boundary:', error, errorInfo);
    }
    // In production, this would send to Sentry (already initialized in main.tsx)
  }

  handleRetry = () => {
    this.props.onRetry?.();
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return <AppErrorFallback onRetry={this.handleRetry} />;
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

function AppErrorFallback({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('bootstrap', { useSuspense: false });
  return <main className="app-startup" role="alert">
    <span className="app-startup__mark" aria-hidden="true">bk.</span>
    <h1>{t('appRecovery.title')}</h1>
    <p>{t('appRecovery.hint')}</p>
    <div className="app-startup__actions">
      <button onClick={onRetry}>{t('common.retry')}</button>
      <button onClick={() => window.location.reload()}>{t('appRecovery.reload')}</button>
    </div>
  </main>;
}
