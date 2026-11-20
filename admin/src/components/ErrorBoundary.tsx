import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Error boundary component for the admin panel that catches JavaScript errors
 * anywhere in the child component tree and displays a fallback UI.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // Log error in development
    if (import.meta.env.DEV) {
      console.error('Admin Error Boundary caught:', error, errorInfo);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <main className="admin-recovery" aria-labelledby="admin-recovery-title">
          <div>
            <h1 id="admin-recovery-title">This admin page couldn’t open.</h1>
            <p role="alert" data-feedback="notice">Try opening it again. If the problem continues, reload the page.</p>
            <div className="admin-recovery__actions">
              <button type="button" onClick={this.handleRetry}>Try again</button>
              <button type="button" onClick={() => window.location.reload()}>Reload page</button>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
