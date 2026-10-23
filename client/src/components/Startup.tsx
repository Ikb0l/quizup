import { lazy, Suspense, useState, type ComponentType } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { ScreenLoading } from './ui/ScreenLoading';

/** A retry needs a fresh lazy type because React caches a rejected import. */
export function Startup({ load }: { load: () => Promise<{ default: ComponentType }> }) {
  const [Entry, setEntry] = useState(() => lazy(load));
  return <ErrorBoundary onRetry={() => setEntry(() => lazy(load))}>
    <Suspense fallback={<ScreenLoading />}><Entry /></Suspense>
  </ErrorBoundary>;
}
