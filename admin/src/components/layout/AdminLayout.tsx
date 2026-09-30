import { Suspense, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import CommandPalette from './CommandPalette';

export default function AdminLayout() {
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isNavigationOpen, setIsNavigationOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isSearchShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
      if (!isSearchShortcut) return;
      event.preventDefault();
      setIsCommandPaletteOpen(true);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="admin-workspace relative min-h-screen">
      <a className="admin-skip-link" href="#admin-content">Skip to content</a>
      <Sidebar open={isNavigationOpen} onClose={() => setIsNavigationOpen(false)} />

      {/* Main content area */}
      <div className="admin-main">
        {/* Header */}
        <Header onOpenNavigation={() => setIsNavigationOpen(true)} onOpenCommandPalette={() => setIsCommandPaletteOpen(true)} />

        {/* Page content */}
        <main id="admin-content" className="admin-content" tabIndex={-1}>
          <div className="admin-content__inner">
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      <CommandPalette open={isCommandPaletteOpen} onClose={() => setIsCommandPaletteOpen(false)} />
    </div>
  );
}

function PageLoader() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="glass-card px-8 py-6 text-center">
        <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-primary-600/25 border-t-primary-600" />
        <p className="mt-3 text-sm text-slate-600">Loading...</p>
      </div>
    </div>
  );
}
